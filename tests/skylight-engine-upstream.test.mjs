import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const cache = new Map();
function load(relative) {
  const url = relative instanceof URL ? relative : new URL(`../src/lib/skylight-engine/${relative}.ts`, import.meta.url);
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {};
  cache.set(url.href, exports);
  const source = ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("require", "exports", source)(name => load(new URL(`${name}.ts`, url)), exports);
  return exports;
}

const { defaultSkylightSnapshot, validateSkylightSnapshot, calculateSkylightDesign, calculateSnapshotSellingPrice } = load("snapshot");
const { defaultSkylightSnapshot: defaultLegacySkylightSnapshot } = load("legacy-53/snapshot");
const { calculate, validateCompany, defaultCompany, defaultProject } = load("skylight");
const { calculate: calculateLegacy, defaultCompany: legacyCompany } = load("legacy-53/skylight");
const { curbSectionProfiles } = load("curb");
const { applySystem } = load("skylight-systems");
const { steelReferenceAxes } = load("steel-reference");
const near = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
const measuredProject = () => ({ ...defaultProject, length: 4, width: 3, screwCount: 0 });
function fixture() {
  const snapshot = defaultSkylightSnapshot();
  snapshot.project = measuredProject();
  snapshot.prices = { ...snapshot.prices, curbConcrete: "0", curbCapping: "0", curbFlashing: "0" };
  snapshot.currency.iqdPerUsd = "1540";
  return snapshot;
}

test("new calculations use version 78 and its independently verified upstream selling price", () => {
  const snapshot = fixture();
  const before = structuredClone(snapshot);
  assert.equal(snapshot.engineVersion, "78");
  const priced = calculateSnapshotSellingPrice(snapshot);
  // Upstream 51f445b: USD 2,970.82 × IQD 1,540, rounded once.
  // The extra USD 150 is ten direct-support brackets, absent in version 53.
  assert.equal(priced.sellingPriceIqd, 4_575_063);
  assert.equal(priced.engineVersion, "78");
  assert.equal(priced.snapshot.engineVersion, "78");
  assert.equal(calculateSnapshotSellingPrice({ ...snapshot, glassOption: "laminated" }).sellingPriceIqd, 5_503_267);
  assert.deepEqual(snapshot, before);
  assert.equal(calculateSnapshotSellingPrice({ ...snapshot, total: 1, sellingPriceIqd: 1, quantity: 100 }).sellingPriceIqd, 4_575_063);
});

test("reviewing an old snapshot dispatches to its original geometry instead of changing the support design", () => {
  const snapshot = defaultLegacySkylightSnapshot();
  snapshot.project = measuredProject();
  const before = structuredClone(snapshot);
  const historical = calculateSkylightDesign(snapshot);
  const original = calculateLegacy(snapshot.project, snapshot.company);
  assert.deepEqual(historical.members, original.members);
  assert.deepEqual(historical.panes, original.panes);
  assert.deepEqual(historical.rows, original.rows);
  assert.deepEqual(historical.curb, original.curb);
  assert.equal(historical.curb.followsRoof, undefined);
  assert.equal(historical.curb.top, 0);
  assert.equal(historical.rows.find(row => row.id === "brackets").value, 0);
  const current = calculateSkylightDesign(fixture());
  assert.equal(current.curb.followsRoof, true);
  assert.equal(current.rows.find(row => row.id === "brackets").value, 10);
  assert.deepEqual(snapshot, before);
});

test("a roof without glazed sides rests on a curb that follows its actual eave elevations", () => {
  const project = measuredProject();
  const design = calculate(project, defaultCompany);
  assert.equal(design.panes.length, 12);
  assert.ok(design.panes.every(pane => pane.group === "roof"));
  assert.equal(design.curb.followsRoof, true);
  near(design.curb.top, 0.45);
  near(design.curb.topMax, 0.6);
  near(design.curb.bottom, 0.25);
  // A 2.19 m² perimeter ring with a 0.275 m average support height.
  near(design.curb.volume, 2.19 * 0.275);
  near(design.mLength, 15.0187383);
  near(design.tLength, 15.04);
  assert.equal(design.rows.find(row => row.id === "brackets").value, 10);
  const sections = curbSectionProfiles(design.curb, 1.7);
  assert.equal(sections.length, 2);
  assert.deepEqual(sections.map(section => Math.max(...section.map(point => point[1]))).sort(), [0.45, 0.6]);
  assert.ok(sections.every(section => section.filter(point => point[1] === 0.25).length === 2));
  const noUnrequestedGlass = calculate({ ...project, glassBaseHeight: 35, sideSelection: "manual" }, defaultCompany);
  assert.equal(noUnrequestedGlass.glassBase, undefined);
  assert.equal(noUnrequestedGlass.panes.length, 12);
});

test("existing side glazing keeps its glass while shared roof-edge mullions are counted once", () => {
  const project = { ...measuredProject(), sides: ["left", "right", "low", "high"] };
  const design = calculate(project, defaultCompany);
  const previous = calculateLegacy(project, legacyCompany);
  assert.equal(design.curb.followsRoof, undefined);
  near(design.curb.top, 0);
  near(design.curb.bottom, -0.2);
  assert.equal(design.panes.length, 26);
  assert.deepEqual(design.panes.map(pane => [pane.group, pane.width, pane.height, pane.area]),
    previous.panes.map(pane => [pane.group, pane.width, pane.height, pane.area]));
  near(design.mLength, 26.2687383);
  near(previous.mLength - design.mLength, 2 * Math.hypot(3, 0.15));
  const shared = design.members.filter(member => member.kind === "m" && ["left", "right"].includes(member.group)
    && member.role?.startsWith("الإطار الخارجي · علوي"));
  assert.equal(shared.length, 0);
  assert.ok(design.members.some(member => member.kind === "fix"), "The independent 4500 inner frame stays present");
});

test("independent glass dimensions fit 120 by 100 cm panels without exceeding either cut limit", () => {
  const project = { ...measuredProject(), length: 6, width: 4 };
  const square = calculate(project, { ...defaultCompany, limit: 100 });
  const rectangular = calculate(project, { ...defaultCompany, limit: 100, limitOther: 120 });
  const reversed = calculate(project, { ...defaultCompany, limit: 120, limitOther: 100 });
  assert.equal(square.panes.length, 24);
  assert.equal(rectangular.panes.length, 20);
  assert.deepEqual(rectangular.panes, reversed.panes);
  assert.ok(rectangular.panes.some(pane => Math.max(pane.width, pane.height) > 1));
  assert.ok(rectangular.panes.every(pane => Math.max(pane.width, pane.height) <= 1.2 + 1e-7
    && Math.min(pane.width, pane.height) <= 1 + 1e-7));
  near(rectangular.mLength, 24.01686906);
});

test("version 78 accepts dimensions through 600 cm while both dimensions retain finite positive validation", () => {
  assert.doesNotThrow(() => validateCompany({ ...defaultCompany, limit: 600, limitOther: 600 }));
  const design = calculate({ ...measuredProject(), length: 6, width: 4 }, { ...defaultCompany, limit: 600, limitOther: 600 });
  assert.equal(design.panes.length, 1);
  for (const key of ["limit", "limitOther"]) for (const invalid of [0, -1, 600.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => validateCompany({ ...defaultCompany, [key]: invalid }));
  }
  const extended = { ...fixture(), company: { ...defaultCompany, limit: 150, limitOther: 120 } };
  assert.equal(validateSkylightSnapshot(extended).engineVersion, "78");
  assert.throws(() => validateSkylightSnapshot({ ...extended, engineVersion: "53" }), /120/,
    "An old design keeps its original validation rules instead of silently becoming version 78");
});

test("the new reference pyramid keeps its requested grid and does not price schematic steel axes as aluminium", () => {
  const project = applySystem(measuredProject(), "pyramid-steel-grid");
  assert.equal(project.length, 7.9);
  assert.equal(project.width, 7.9);
  assert.equal(project.glassBaseHeight, 50);
  const design = calculate(project, defaultCompany);
  assert.equal(design.panes.length, 72);
  assert.equal(design.panes.filter(pane => pane.group === "roof").length, 48);
  near(design.mLength, 215.19139651796374);
  assert.equal(design.tLength, 0);
  const before = structuredClone({ members: design.members, rows: design.rows });
  const axes = steelReferenceAxes(design);
  assert.equal(axes.length, 32);
  assert.ok(axes.every(([a, b]) => Math.hypot(...a.map((coordinate, index) => coordinate - b[index])) > 0));
  assert.deepEqual({ members: design.members, rows: design.rows }, before);
  assert.equal(design.rows.find(row => row.id === "steel").unit, "USD");
  assert.equal(design.rows.find(row => row.id === "steel").value, null, "Steel remains an explicitly priced manual item");
  assert.ok(design.warnings.some(warning => warning.includes("يتجاوز حد الزجاج")));
  assert.ok(design.warnings.some(warning => warning.includes("محاور توضيحية فقط")));
  assert.deepEqual(steelReferenceAxes(calculate(measuredProject(), defaultCompany)), []);
});
