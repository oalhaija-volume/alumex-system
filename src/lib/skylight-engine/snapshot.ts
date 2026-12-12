import { validateCurrency, convertUsdToIqd, type CurrencyPreferences } from "./currency";
import { defaultPrices, quoteQuantities, setGlassPrice, type GlassPricePreset } from "./pricing";
import { calculate, cutNames, defaultCompany, defaultProject, heightNames, openingNames, shapeNames, validateCompany, validateProject, type Company, type Design, type Project } from "./skylight";
import { skylightSystems } from "./skylight-systems";
import { calculate as calculateLegacyDesign, type Project as LegacyProject } from "./legacy-53/skylight";
import { calculateSnapshotSellingPrice as calculateLegacySellingPrice, validateSkylightSnapshot as validateLegacySnapshot, SkylightIncompletePricingError as LegacyIncompletePricingError } from "./legacy-53/snapshot";

export const SKYLIGHT_ENGINE_VERSION = "78" as const;

export type SkylightInputIssue = {
  id: string;
  kind: "price" | "quantity";
  label: string;
  labelAr: string;
};

export class SkylightIncompletePricingError extends Error {
  readonly missingInputs: SkylightInputIssue[];

  constructor(missingInputs: SkylightInputIssue[]) {
    super("Complete all skylight quantities and prices before updating the quotation.");
    this.name = "SkylightIncompletePricingError";
    this.missingInputs = missingInputs;
  }
}

/** One design and one selling price for one physical skylight. */
export type SkylightDesignSnapshot = {
  engineVersion: "53" | typeof SKYLIGHT_ENGINE_VERSION;
  project: Project;
  company: Company;
  prices: Record<string, string>;
  currency: CurrencyPreferences;
  glassOption: GlassPricePreset;
};

export function defaultSkylightSnapshot(): SkylightDesignSnapshot {
  return {
    engineVersion: SKYLIGHT_ENGINE_VERSION,
    project: { ...defaultProject, sides: [] },
    company: { ...defaultCompany },
    prices: defaultPrices(),
    currency: { currency: "IQD", iqdPerUsd: "", showUsd: true, showIqd: true },
    glassOption: "standard",
  };
}

/** Render saved designs with the same engine that originally priced them. */
export function calculateSkylightDesign(snapshot: Pick<SkylightDesignSnapshot, "engineVersion" | "project" | "company">): Design {
  if (snapshot.engineVersion === "53") return calculateLegacyDesign(snapshot.project as LegacyProject, snapshot.company);
  if (snapshot.engineVersion === SKYLIGHT_ENGINE_VERSION) return calculate(snapshot.project, snapshot.company);
  throw new Error("Invalid skylight design or calculator version.");
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Validate the JSON envelope before passing nested CAD geometry to the engine.
// The request handler also applies a byte limit; these limits bound traversal.
function validateJson(value: unknown, depth = 0, counter = { nodes: 0 }): void {
  if (++counter.nodes > 350_000 || depth > 18) throw new Error("The skylight design is too large.");
  if (value === undefined || value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Enter valid finite skylight measurements.");
    return;
  }
  if (typeof value === "string") {
    if (value.length > 50_000) throw new Error("A skylight text field is too long.");
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 22_000) throw new Error("The skylight has too many CAD elements.");
    for (const item of value) validateJson(item, depth + 1, counter);
    return;
  }
  if (!object(value)) throw new Error("Invalid skylight design data.");
  if (Object.keys(value).length > 10_000) throw new Error("The skylight design is too large.");
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") throw new Error("Invalid skylight design field.");
    validateJson(item, depth + 1, counter);
  }
}

/** Validate a saveable draft; missing prices or exchange rate can remain pending. */
export function validateSkylightSnapshot(value: unknown): SkylightDesignSnapshot {
  validateJson(value);
  // Legacy snapshots remain byte-for-byte compatible; an upgrade is an
  // explicit new working revision, never an automatic relabel of saved data.
  if (object(value) && value.engineVersion === "53") return validateLegacySnapshot(value);
  if (!object(value) || value.engineVersion !== SKYLIGHT_ENGINE_VERSION || !object(value.project) || !object(value.company) || !object(value.prices) || !object(value.currency)) {
    throw new Error("Invalid skylight design or calculator version.");
  }
  if (!["standard", "laminated", "custom"].includes(String(value.glassOption))) throw new Error("Select the skylight glass option.");
  const entries = Object.entries(value.prices);
  if (entries.length > 40 || entries.some(([key, price]) => key.length > 80 || typeof price !== "string" || price.length > 64 || (price.trim() !== "" && (!Number.isFinite(Number(price)) || Number(price) < 0 || Number(price) > 1e12)))) {
    throw new Error("Enter valid nonnegative skylight prices.");
  }
  let project = value.project as Project;
  const company = value.company as Company;
  for (const [selected, allowed] of [[project.opening, openingNames], [project.cutMode, cutNames], [project.heightMode, heightNames], [project.paneShape, shapeNames]] as const) {
    if (selected !== undefined && (typeof selected !== "string" || !Object.hasOwn(allowed, selected))) throw new Error("Select valid skylight opening, roof and cutting options.");
  }
  if (project.systemId !== undefined && !skylightSystems.some(system => system.id === project.systemId)) throw new Error("Select a valid skylight system.");
  if (project.cad !== undefined) {
    const cad = project.cad;
    const point = (item: unknown, dimensions: number) => Array.isArray(item) && item.length === dimensions && item.every(coordinate => typeof coordinate === "number" && Number.isFinite(coordinate) && Math.abs(coordinate) <= 10_000);
    if (!object(cad) || typeof cad.name !== "string" || cad.name.length > 255 || !["opening", "model"].includes(cad.mode) || !Array.isArray(cad.opening) || cad.opening.length < 3 || cad.opening.some(item => !point(item, 2)) || !Array.isArray(cad.members) || !Array.isArray(cad.panes) || !Array.isArray(cad.warnings) || cad.warnings.some(item => typeof item !== "string") || typeof cad.sourceUnits !== "string") throw new Error("Invalid imported skylight CAD model.");
    for (const member of cad.members) {
      if (!object(member) || typeof member.id !== "string" || !["m", "t", "fix", "edge"].includes(member.kind) || !["roof", "left", "right", "low", "high"].includes(member.group) || !point(member.a, 3) || !point(member.b, 3) || typeof member.length !== "number" || member.length <= 0 || member.length > 100_000 || (member.path !== undefined && (!Array.isArray(member.path) || member.path.length < 2 || member.path.some(item => !point(item, 3))))) throw new Error("Invalid CAD skylight profile.");
    }
    for (const pane of cad.panes) {
      if (!object(pane) || typeof pane.id !== "string" || !["roof", "left", "right", "low", "high"].includes(pane.group) || !Array.isArray(pane.polygon) || pane.polygon.length < 3 || pane.polygon.some(item => !point(item, 3)) || !Array.isArray(pane.cut) || pane.cut.length < 3 || pane.cut.some(item => !point(item, 2)) || ![pane.width, pane.height, pane.area, pane.perimeter].every(item => typeof item === "number" && Number.isFinite(item) && item > 0)) throw new Error("Invalid CAD skylight glass pane.");
    }
    // Lengths in a DXF snapshot are derived data. Rebuild them from the actual
    // centerline coordinates so an edited client length cannot set the price.
    const members = cad.members.map(member => {
      const path = member.path ?? [member.a, member.b];
      const distance = (a: number[], b: number[]) => Math.hypot(...a.map((coordinate, index) => coordinate - b[index]));
      if (distance(path[0], member.a) > 1e-6 || distance(path[path.length - 1], member.b) > 1e-6) throw new Error("CAD profile endpoints do not match its path.");
      const length = path.slice(1).reduce((sum, endpoint, index) => sum + distance(path[index], endpoint), 0);
      if (length <= 1e-7) throw new Error("A CAD skylight profile has no length.");
      return { ...member, length };
    });
    project = { ...project, cad: { ...cad, members } };
  }
  validateProject(project);
  validateCompany(company);
  validateCurrency(value.currency);
  return {
    engineVersion: SKYLIGHT_ENGINE_VERSION,
    project,
    company,
    prices: Object.fromEntries(entries) as Record<string, string>,
    currency: value.currency as CurrencyPreferences,
    glassOption: value.glassOption as GlassPricePreset,
  };
}

/** Recompute the engineer's selling price on the server; never accept a client total. */
export function calculateSnapshotSellingPrice(value: unknown): {
  snapshot: SkylightDesignSnapshot;
  sellingPriceIqd: number;
  engineVersion: string;
} {
  const snapshot = validateSkylightSnapshot(value);
  if (snapshot.engineVersion === "53") {
    try { return calculateLegacySellingPrice(snapshot); }
    catch (error) {
      if (error instanceof LegacyIncompletePricingError) throw new SkylightIncompletePricingError(error.missingInputs);
      throw error;
    }
  }
  const design = calculate(snapshot.project, snapshot.company);
  const prices = snapshot.glassOption === "custom" ? snapshot.prices : setGlassPrice(snapshot.prices, snapshot.glassOption);
  const quote = quoteQuantities(design.rows, prices, design.company.waste);
  if (!quote.complete) {
    const missingInputs: SkylightInputIssue[] = [];
    for (const [index, line] of quote.lines.entries()) {
      if (line.amount !== null) continue;
      const label = { id: line.id, label: line.label, labelAr: design.rows[index].ar };
      if (line.quantity === null) missingInputs.push({ ...label, kind: "quantity" });
      if (line.rate === null) missingInputs.push({ ...label, kind: "price" });
    }
    throw new SkylightIncompletePricingError(missingInputs);
  }
  if (quote.total <= 0) throw new Error("The skylight selling price must be greater than zero.");
  const converted = convertUsdToIqd(quote.total, snapshot.currency.iqdPerUsd);
  if (converted.error === "rate") throw new Error("Enter a valid IQD exchange rate before updating the quotation.");
  if (converted.total === null || !Number.isSafeInteger(converted.total) || converted.total <= 0) throw new Error("The skylight selling price must be a positive whole IQD amount within the supported range.");
  return {
    snapshot: { ...snapshot, prices },
    sellingPriceIqd: converted.total,
    engineVersion: SKYLIGHT_ENGINE_VERSION,
  };
}
