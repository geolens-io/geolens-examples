import assert from "node:assert/strict";
import test from "node:test";
import { exportCatalog } from "./export-catalog.mjs";

const path = "maplibre/features.html";
const thumb = "assets/maplibre-features.jpg";
const card = `{
  title: "A map",
  thumb: "${thumb}",
  live: "${path}", source: "${path}",
},`;
const gallery = (entry) => `const EXAMPLES = [
${entry}
  { source: "python/analyze.py" },
];`;

test("exports browser cards with a matching source and thumbnail", () => {
  assert.deepEqual(exportCatalog(gallery(card), [{ path }]), [{ title: "A map", path, thumb }]);
});

test("rejects missing, duplicate and unverified browser cards", () => {
  assert.throws(() => exportCatalog(gallery(""), [{ path }]), /manifest/);
  assert.throws(() => exportCatalog(gallery(card + "\n" + card), [{ path }]), /duplicate/);
  assert.throws(() => exportCatalog(gallery(card), [{ path: "leaflet/features.html" }]), /manifest/);
});

test("rejects mismatched sources, absent thumbnails and expressions", () => {
  for (const invalid of [
    card.replace('source: "maplibre', 'source: "leaflet'),
    card.replace(thumb, "assets/absent.jpg"),
    card.replace(thumb, "../example.jpg"),
    card.replace(`"${thumb}"`, `"${thumb}" + other`),
    card.replace(`"${thumb}"`, `"${thumb}"\n    + other`),
  ]) {
    assert.throws(() => exportCatalog(gallery(invalid), [{ path }]));
  }
});
