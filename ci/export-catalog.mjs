import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const root = join(import.meta.dirname, "..");

// Only read double-quoted literals. Gallery scripts are never run by the exporter.
function literal(card, key) {
  const entries = [...card.matchAll(new RegExp(String.raw`(?:^|,|\n)\s*${key}\s*:\s*("(?:[^"\\]|\\.)*")\s*(?=,|$)`, "g"))];
  if (entries.length !== 1) throw new Error(`Expected one ${key} string in gallery card`);
  return JSON.parse(entries[0][1]);
}

export function exportCatalog(html, manifest) {
  const cards = html.match(/const EXAMPLES = \[([\s\S]*?)^\s*\];/m)?.[1];
  if (!cards) throw new Error("Gallery EXAMPLES array missing");
  const entries = [];
  const paths = new Set();
  for (const card of cards.split(/^\s*\},\s*$/m)) {
    if (!/(?:^|,)\s*live\s*:/m.test(card)) continue;
    const path = literal(card, "live");
    const thumb = literal(card, "thumb");
    if (paths.has(path)) throw new Error(`duplicate live path: ${path}`);
    if (!/^[a-z0-9-]+\/[a-z0-9-]+\.html$/.test(path) || literal(card, "source") !== path) {
      throw new Error(`Invalid live path or mismatched source: ${path}`);
    }
    if (!/^assets\/[a-z0-9-]+\.jpg$/.test(thumb)) throw new Error(`Invalid thumbnail: ${thumb}`);
    for (const file of [path, thumb]) {
      if (!lstatSync(join(root, file)).isFile()) throw new Error(`Expected a file: ${file}`);
    }
    paths.add(path);
    entries.push({ title: literal(card, "title"), path, thumb });
  }
  const verified = new Set(manifest.map(({ path }) => path));
  if (!paths.size || paths.size !== manifest.length || !paths.isSubsetOf(verified)) {
    throw new Error("Live cards must match ci/manifest.json exactly");
  }
  return entries;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { check: { type: "boolean" } } });
  const html = readFileSync(join(root, "index.html"), "utf8");
  const manifest = JSON.parse(readFileSync(join(root, "ci/manifest.json"), "utf8"));
  const output = JSON.stringify(exportCatalog(html, manifest), null, 2) + "\n";
  const file = join(root, "catalog.json");
  if (values.check) {
    if (readFileSync(file, "utf8") !== output) {
      throw new Error("Stale catalog.json. Run node ci/export-catalog.mjs");
    }
  } else {
    writeFileSync(file, output);
  }
}
