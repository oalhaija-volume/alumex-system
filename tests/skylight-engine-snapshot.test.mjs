import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const cache = new Map();
function load(url) {
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {};
  cache.set(url.href, exports);
  const source = ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("require", "exports", source)(name => load(new URL(`${name}.ts`, url)), exports);
  return exports;
}

const { defaultSkylightSnapshot, validateSkylightSnapshot, calculateSnapshotSellingPrice, SkylightIncompletePricingError } = load(new URL("../src/lib/skylight-engine/snapshot.ts", import.meta.url));
const { defaultSkylightSnapshot: defaultLegacySkylightSnapshot } = load(new URL("../src/lib/skylight-engine/legacy-53/snapshot.ts", import.meta.url));
const { mullionSection, pressureSection, capSection } = load(new URL("../src/lib/skylight-engine/profile-sections.ts", import.meta.url));
const { area } = load(new URL("../src/lib/skylight-engine/geometry.ts", import.meta.url));

function fixture(version = "53") {
  const snapshot = version === "53" ? defaultLegacySkylightSnapshot() : defaultSkylightSnapshot();
  snapshot.project = { ...snapshot.project, length: 4, width: 3, screwCount: 0 };
  snapshot.prices = { ...snapshot.prices, curbConcrete: "0", curbCapping: "0", curbFlashing: "0" };
  snapshot.currency.iqdPerUsd = "1540";
  return snapshot;
}

test("one 4×3m skylight transfers the original engine total as its selling price without markup", () => {
  const snapshot = fixture();
  const before = structuredClone(snapshot);
  const result = calculateSnapshotSellingPrice(snapshot);
  // Engine 53 standard USD 2,820.82 × the entered IQD 1,540 rate, rounded once.
  assert.equal(result.sellingPriceIqd, 4_344_063);
  assert.equal(result.engineVersion, "53");
  assert.deepEqual(snapshot, before);
  assert.equal(calculateSnapshotSellingPrice({ ...snapshot, total: 1, sellingPriceIqd: 1, quantity: 100 }).sellingPriceIqd, result.sellingPriceIqd);
});

test("an existing version 53 draft remains saveable without relabeling or repricing", () => {
  const snapshot = fixture();
  snapshot.currency.iqdPerUsd = "";
  const before = structuredClone(snapshot);
  const validated = validateSkylightSnapshot(snapshot);
  assert.deepEqual(validated, before);
  assert.equal(validated.engineVersion, "53");
  assert.deepEqual(snapshot, before);
});

test("an existing completed version 53 calculation retains its original selling price", () => {
  const completed = {
    status: "completed", engine_version: "53", selling_price_iqd: 4_344_063,
    snapshot: fixture(),
  };
  const before = structuredClone(completed);
  const recalculated = calculateSnapshotSellingPrice(completed.snapshot);
  assert.equal(recalculated.engineVersion, completed.engine_version);
  assert.equal(recalculated.snapshot.engineVersion, "53");
  assert.equal(recalculated.sellingPriceIqd, completed.selling_price_iqd);
  assert.deepEqual(completed, before);
});

test("the selected glass option is authoritative and manual totals are added once", () => {
  const snapshot = fixture();
  assert.equal(calculateSnapshotSellingPrice({ ...snapshot, glassOption: "laminated" }).sellingPriceIqd, 5_272_267);
  const forgedStandard = { ...snapshot, prices: { ...snapshot.prices, glassRoof: "1" } };
  assert.equal(calculateSnapshotSellingPrice(forgedStandard).sellingPriceIqd, 4_344_063);
  assert.ok(calculateSnapshotSellingPrice({ ...forgedStandard, glassOption: "custom" }).sellingPriceIqd < 4_344_063);
  snapshot.prices.other = "125.75";
  snapshot.prices.steel = "200.25";
  assert.equal(calculateSnapshotSellingPrice(snapshot).sellingPriceIqd, 4_846_103);
});

test("an unfinished exchange rate is saveable as a draft and cannot complete the quotation price", () => {
  const snapshot = fixture();
  snapshot.currency.iqdPerUsd = "";
  assert.equal(validateSkylightSnapshot(snapshot).currency.iqdPerUsd, "");
  assert.throws(() => calculateSnapshotSellingPrice(snapshot), /exchange rate/);
  for (const rate of ["0", "-1", "Infinity", "not-a-rate"]) {
    assert.throws(() => calculateSnapshotSellingPrice({ ...snapshot, currency: { ...snapshot.currency, iqdPerUsd: rate } }));
  }
  snapshot.currency.iqdPerUsd = "١٥٤٠";
  assert.equal(calculateSnapshotSellingPrice(snapshot).sellingPriceIqd, 4_344_063);
});

test("completion rejects missing quantities, missing prices, negative prices and unsafe totals", () => {
  const noScrews = fixture();
  delete noScrews.project.screwCount;
  assert.throws(() => calculateSnapshotSellingPrice(noScrews), /Complete all skylight/);
  const noMullionRate = fixture();
  delete noMullionRate.prices.mullion;
  assert.throws(() => calculateSnapshotSellingPrice(noMullionRate), /Complete all skylight/);
  const negative = fixture();
  negative.prices.other = "-1";
  assert.throws(() => calculateSnapshotSellingPrice(negative), /nonnegative/);
  const huge = fixture();
  huge.prices.other = "1000000000000";
  huge.currency.iqdPerUsd = "1000000000";
  assert.throws(() => calculateSnapshotSellingPrice(huge), /supported range/);
});

for (const [version, expectedPrice] of [["53", 4_344_063], ["78", 4_575_063]]) {
  for (const price of [undefined, "", "   "]) {
    test(`engine ${version} excludes unentered base prices ${JSON.stringify(price)} without changing snapshot values`, () => {
      for (const material of ["concrete", "steel", "aluminium", ...(version === "78" ? ["other"] : [])]) {
        const snapshot = fixture(version);
        snapshot.project.curb = { height: 20, width: 15, material };
        for (const id of ["curbConcrete", "curbFrame", "curbCapping", "curbFlashing"]) {
          if (price === undefined) delete snapshot.prices[id];
          else snapshot.prices[id] = price;
        }
        const before = structuredClone(snapshot);
        assert.deepEqual(validateSkylightSnapshot(snapshot), before);
        const result = calculateSnapshotSellingPrice(snapshot);
        assert.equal(result.sellingPriceIqd, expectedPrice, material);
        assert.deepEqual(result.snapshot.prices, before.prices);
        assert.deepEqual(snapshot, before);
      }
    });
  }

  test(`engine ${version} includes each entered optional base cost`, () => {
    for (const id of ["curbConcrete", "curbFrame", "curbCapping", "curbFlashing"]) {
      const snapshot = fixture(version);
      if (id === "curbFrame") snapshot.project.curb = { height: 20, width: 15, material: "steel" };
      snapshot.prices[id] = "5";
      const before = structuredClone(snapshot);
      const result = calculateSnapshotSellingPrice(snapshot);
      assert.ok(result.sellingPriceIqd > expectedPrice, `${id} must contribute to the selling price`);
      if (id === "curbFlashing") assert.equal(result.sellingPriceIqd, expectedPrice + 117_040);
      assert.equal(result.snapshot.prices[id], "5");
      assert.deepEqual(snapshot, before);
    }
  });

  test(`engine ${version} still rejects invalid optional base prices`, () => {
    for (const id of ["curbConcrete", "curbFrame", "curbCapping", "curbFlashing"]) {
      for (const price of ["-1", "not-a-price", "Infinity"]) {
        const snapshot = fixture(version);
        snapshot.prices[id] = price;
        assert.throws(() => calculateSnapshotSellingPrice(snapshot), /nonnegative/);
      }
    }
  });

  test(`engine ${version} still identifies a missing core unit price when base prices are blank`, () => {
    const snapshot = fixture(version);
    snapshot.prices.mullion = "";
    for (const id of ["curbConcrete", "curbCapping", "curbFlashing"]) snapshot.prices[id] = "";
    assert.throws(() => calculateSnapshotSellingPrice(snapshot), error => {
      assert.ok(error instanceof SkylightIncompletePricingError);
      assert.deepEqual(error.missingInputs.map(({ id, kind }) => ({ id, kind })), [{ id: "mullion", kind: "price" }]);
      assert.ok(error.missingInputs.every(issue => issue.label && /[\u0600-\u06ff]/.test(issue.labelAr)));
      return true;
    });
  });
}

test("completion distinguishes missing screw quantities from missing unit prices", () => {
  const snapshot = fixture();
  delete snapshot.project.screwCount;
  delete snapshot.prices.screws;
  assert.throws(() => calculateSnapshotSellingPrice(snapshot), error => {
    assert.deepEqual(error.missingInputs.map(({ id, kind }) => ({ id, kind })), [
      { id: "screws", kind: "quantity" }, { id: "screws", kind: "price" },
    ]);
    return true;
  });
});

test("invalid design enums, non-finite measurements and unsupported engine versions are rejected", () => {
  for (const key of ["opening", "heightMode", "paneShape", "cutMode", "systemId"]) {
    const snapshot = fixture();
    snapshot.project[key] = "unknown-option";
    assert.throws(() => calculateSnapshotSellingPrice(snapshot));
  }
  const invalid = fixture();
  invalid.project.length = Number.NaN;
  assert.throws(() => validateSkylightSnapshot(invalid), /finite/);
  assert.throws(() => validateSkylightSnapshot({ ...fixture(), engineVersion: "unrecognized" }), /version/);
});

test("imported CAD profile lengths are rebuilt from centerlines before pricing", () => {
  const snapshot = fixture();
  snapshot.project = {
    ...snapshot.project, length: 1, width: 1, opening: "custom", cutMode: "custom",
    cad: {
      name: "one-skylight.dxf", mode: "model", sourceUnits: "m", warnings: [],
      opening: [[0, 0], [1, 0], [1, 1], [0, 1]],
      members: [{ id: "M1", kind: "m", group: "roof", a: [0, 0, 0.45], b: [1, 0, 0.45], length: 999 }],
      panes: [{ id: "G1", group: "roof", polygon: [[0, 0, 0.45], [1, 0, 0.45], [1, 1, 0.45], [0, 1, 0.45]], cut: [[0, 0], [1, 0], [1, 1], [0, 1]], width: 1, height: 1, area: 1, perimeter: 4 }],
    },
  };
  const clean = validateSkylightSnapshot(snapshot);
  assert.equal(clean.project.cad.members[0].length, 1);
  assert.equal(snapshot.project.cad.members[0].length, 999);
  assert.equal(calculateSnapshotSellingPrice(clean).sellingPriceIqd, calculateSnapshotSellingPrice(snapshot).sellingPriceIqd);
  const malformed = structuredClone(snapshot);
  malformed.project.cad.members[0].path = [[2, 0, 0.45], [1, 0, 0.45]];
  assert.throws(() => calculateSnapshotSellingPrice(malformed), /endpoints/);
});

test("dependency-free profile triangulation preserves original outline areas and extrusion holes", () => {
  for (const build of [mullionSection, pressureSection, capSection]) {
    const section = build(0.06, 0.08);
    const expected = area(section.outer) - section.holes.reduce((sum, hole) => sum + area(hole), 0);
    const actual = section.triangles.reduce((sum, triangle) => sum + area(triangle), 0);
    assert.ok(Math.abs(actual - expected) < 1e-12, `${build.name}: ${actual} vs ${expected}`);
  }
});
