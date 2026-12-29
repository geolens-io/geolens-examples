# Contributing

This repo holds runnable examples for consuming GeoLens: one source file per example, no build step, no framework glue beyond what the library itself needs.

## Two kinds of example

**Live.** A read, made anonymously, against the public demo. One source file, zero setup, and CI replays it against `demo.getgeolens.com` on every pull request and every push to `main`. Nearly everything here is one of these, and the rules in the next section are written for them.

**Workflow.** An example CI cannot replay on every push: it authenticates, or writes, or drives an application no hosted runner has. `cli/` and `qgis/` are the two. Applying a catalog manifest is a write and the demo accepts no anonymous writes; QGIS is a desktop application, and `qgis/verify.py` needs the Python that ships with it, so it runs once a month inside the upstream QGIS container rather than on every push. A workflow example may hold more than one file, typically a manifest or project, a workflow YAML and a README, and CI checks whichever part runs with no credential, which for `cli/` means offline schema validation. Two things are not negotiable. The README says plainly which steps need a real instance or a desktop, so a green build is never read as a verified apply. And nothing in the repo is a credential.

## What makes a good example here

- One file. No bundler and no `package.json` for the example itself: the library loads from a pinned CDN `<script>`, ES module `import` or `<link>` (or, for `python/` and `duckdb/`, a single-file `uv run` script with inline dependencies). Two examples serve local assets beside their HTML. `maplibre/pmtiles.html` serves `subway-lines.pmtiles`. `copc/autzen.html` serves the WebAssembly decoder from `laz-perf@0.0.7/lib/web/` with its Apache license. Keep the file, its integrity hash and the esm.sh dependency pin in sync.
- Pin the library version explicitly (e.g. `maplibre-gl@6.17.0`), not `@latest`. A silent upstream upgrade shouldn't be what breaks someone's afternoon.
- CDN `<script src>` (classic or module) and `<link href>` assets carry `integrity` (sha384) and `crossorigin="anonymous"`, and an import map carries `integrity` entries for the CDN modules it maps and for every CDN URL an inline script imports directly (`import ... from`, `import "..."`, `import("...")`). After changing a pin, run `node ci/check-sri.mjs --write` to refresh the hashes and `node ci/check-sri.mjs` to verify them; CI runs the check on every pull request. Write those tags with lowercase names and double-quoted values; the check fails on any other spelling rather than skipping it. SRI cannot cover what a library fetches for itself (Cesium's workers and assets, MapLibre's worker chunk), esm.sh (the modules its output imports are not ours to hash, so those imports are not checked), or the floating `js.arcgis.com/5.1` loader.
- Runs anonymously against the public demo (`https://demo.getgeolens.com`) with zero setup. Readers change the `GEOLENS` constant near the top and replace demo collection IDs, table names or share links with their own; examples that discover datasets also need matching data on that instance.
- Comment the *why*, not the *what*. The existing examples explain things like why a plain `<img>` tile load skips the CORS check while `crossOrigin`-set `<img>` and `fetch`/WebGL loading both need the header, or why OpenLayers reprojects GeoJSON automatically, not what `new ol.Map(...)` does.

## What CI checks

`.github/workflows/verify.yml` runs on every pull request, on pushes to `main`, every morning on a schedule, and whenever `geolens-io/geolens` sends a `demo-reseeded` dispatch. A failed scheduled or reseed run opens or updates one `Scheduled verification is red` issue. The issue records which engines failed. A green scheduled or reseed run can close the issue only if it started after the latest failure began and covered all browsers from the failed runs. After a Firefox failure, for example, all three engines must pass.

- **Demo fixtures**: `ci/check-fixtures.mjs` probes the demo datasets, tile paths, exports and any share token named in `ci/fixtures.json`, which is where the IDs hardcoded across the examples are declared. It checks each saved map the gallery links by UUID. The browser sweep also renders Manhattan from its saved style. `ci/check-saved-style.mjs` forces a tile failure and checks that only the matching retry clears it. Red there means the demo changed under the examples, not that an example broke.
- **Browser examples**: `ci/verify-examples.mjs` loads every entry in `ci/manifest.json` with Playwright against the real demo. A page passes only if it reaches the demo, loads the specific data its manifest entry names, gets features back rather than an empty collection, keeps the console free of errors from the demo or the page itself, and actually paints. The middle of the viewport is screenshotted and must not be a flat fill. HTTP status alone is not the check: a vector tile answers 200 with its source-layer named wrong while the map stays blank. Failures from third-party hosts (a CDN, an analytics beacon) and cancelled requests are reported but never fail the build, and a page that fails is retried once before it counts as red. Every run sweeps Chromium. Monday runs, manual runs and every revision of a `chore/pins-auto` pull request also sweep Firefox and WebKit (`BROWSERS=chromium,firefox,webkit`). The job summary lists the revision and a row per engine. The viewport example also has to switch to nonempty cluster tiles, paint them and draw individual points again after zooming back in.
- **COPC range limits**: `ci/check-copc-ranges.mjs` checks that the viewer cancels an oversized response on the first excess byte, even without a `Content-Length` header.
- **Popup safety and imagery states**: `ci/check-popup-safety.mjs` re-checks the popup XSS fix, and `ci/check-imagery-status.mjs` exercises the imagery catalog-probe states that the live demo never reaches.
- **Building details** in the saved Manhattan map work with a click or Enter at the map center. The saved-style check covers missing attributes, clearing the readout after a pan and Escape in the embedded view.
- **Catalog states and mobile layout**: `ci/check-catalog-status.mjs` checks the three catalog panels at 390 px and exercises loading, empty, failed and partial catalog responses, dataset switching, declared field types, tile templates and recovery in the TypeScript example. It also tests literal search overlap and approximate totals.
- **First map**. `ci/check-first-map.mjs` checks the first links without JavaScript, keyboard access to station details and the embedded map controls at 320 px.
- **Partial tiles**. `ci/check-tile-status.mjs` checks that an unrelated tile response cannot clear a failed tile warning. It also checks retries, viewport changes and the difference between exact and estimated counts.
- **Subresource integrity**: `ci/check-sri.mjs` fetches every pinned CDN `<script>`/`<link>` (and import map or directly imported module) and fails when a page lacks `integrity` or its hash no longer matches the file.
- **CDN advisories** come from OSV. Run `uv run ci/check-cdn-advisories.py` to check exact npm pins in unpkg, jsDelivr and esm.sh URLs, including esm.sh `deps` overrides. The check skips the floating ArcGIS loader and dependencies the pages never name. An advisory or a failed OSV lookup warns on pull requests and fails other runs. The log names each affected page and pin alongside the advisory ID.
- **Offline checks** run `ci/check-examples.py` with dummy credentials and synthetic responses. They cover credential handling, paging, dashboard scope, estimated counts and notebook links. The publishing checks run the workflow steps with a stub CLI that returns share links and dry-run reports.
- **Python examples**: runs `python/analyze.py` with `uv run` and checks it produces `subway.png`, then `python/sdk-catalog.py`, `python/dcat-harvest.py`, `python/stories-dashboards.py`, `python/stac-pixels.py` and `duckdb/query.py` the same way, and executes the two leafmap notebooks headlessly. Each script has its own step. `ci/check-stac-anonymous.py` checks that a local asset server receives no GDAL credentials. The STAC example checks for valid pixels and variation in a 64×64 window. `duckdb/query.py` needs no artifact check: it asserts its own row counts, the extent its coordinates project into, and the shape of its spatial join, and exits non-zero when one is wrong.
- **Version pins**: `ci/check-pins.py` reads every GeoLens client pin in the repo (`geolens`, `@geolens/sdk`, `geolens-mcp`, `geolens-cli`) and fails if they disagree. It also asks the demo what version it runs and warns, without failing, when the demo has moved ahead of the pins.
- **Outbound links**: `ci/check-links.py` collects every link to `docs.getgeolens.com`, `getgeolens.com` and a `github.com/geolens-io/...` file, directory, issue or pull request, including links in notebook Markdown cells, and GETs each one (a github.com page whose body is not read gets a HEAD instead, since the GET of a large blob page 503s about every other time). A docs or marketing link with a `#fragment` must also find `id="<fragment>"` on the page, so a renamed heading fails the same way a renamed route does. Either failure names the URL, what was wrong and the files that carry it. Links into this repo's own `main` are checked against the checkout instead, so a pull request that adds a file and links it is not failed for a page GitHub cannot serve until the merge.
- **Docs contract**: `ci/check-contract.py` fetches `https://getgeolens.com/docs-contract.json`, the facts every GeoLens surface is held to, and fails on any of its `forbidden` patterns or on an install line that is not exactly its one-liner. A contract it cannot fetch only warns.
- **MCP example**: `ci/check-mcp.py` spawns the exact `geolens-mcp` version pinned in `mcp/clients/generic.json`, then the latest release. The pin gates the build, since that is what the docs tell people to install; the float only warns.
- **CLI manifest**: `geolens validate cli/geolens.yaml` and `geolens schema` against the pinned `geolens-cli`. Both are offline, so they check that the manifest still matches the schema that release packages without needing an instance or a credential. The `apply` steps `cli/README.md` documents are not run here and cannot be.

`.github/workflows/qgis.yml` runs on the first day of each month and on demand. No hosted runner has QGIS, so it runs `qgis/verify.py` inside the upstream `qgis/qgis` image, once on 4.4 and once on 3.44 LTR, each pinned by digest, with `QT_QPA_PLATFORM=offscreen`: the two subway collections over OGC API - Features and the DEM as XYZ tiles have to load, count right and draw. It runs monthly because the providers it exercises change with QGIS releases rather than with commits to this repo.

`.github/workflows/release-dispatch.yml` listens for a `geolens-release` dispatch from `geolens-io/geolens` when it publishes a GA release. If the pins already match, the workflow logs a notice and stops. For a newer release, the workflow runs `ci/check-pins.py --bump` on `chore/pins-auto`. The workflow opens a pull request with a checklist or adds the bump and a comment to the open pull request, preserving fixes on that branch. While the organisation disables "Allow GitHub Actions to create and approve pull requests", the workflow opens or updates an issue linking the branch. Open the pull request from that link before pushing fixes.
The workflow waits up to 30 minutes for PyPI to serve `geolens`, `geolens-cli` and `geolens-mcp`, npm to serve `@geolens/sdk` and the demo to report a healthy matching version. It then dispatches **Verify examples** on the branch. If the wait expires, the dispatch fails and leaves a comment on the pull request or fallback issue. Once publication and deployment finish, run `gh workflow run verify.yml --ref chore/pins-auto` and rerun any failed pull request checks. Every run on that branch checks availability again. Before merging, confirm that **Verify examples** passed on the latest revision and the summary shows all three browsers.
Keep pins out of `.github/workflows`. The workflow token cannot push changes there, so `ci/check-pins.py` rejects those pins. `verify.yml` reads its CLI version from `cli/github-actions.yml`.

After editing browser cards in `index.html`, run `node ci/export-catalog.mjs` and include the updated `catalog.json`. Run `node --test ci/export-catalog.test.mjs` and `node ci/export-catalog.mjs --check` to check the export against the gallery, local files and browser manifest.

If your PR adds or changes a browser example, add or update its entry in `ci/manifest.json` and the status row in the README table. Otherwise CI isn't actually checking what you changed — and a README row claiming a directory is verified with nothing backing it fails the build on its own. An entry is four keys, five when the page draws more than one layer of its own:

```json
{
  "path": "maplibre/vector-tiles.html",
  "wait": 8000,
  "requireUrls": ["/api/tiles/data.nyc_subway_lines_mta/"],
  "minDataResponses": 3
}
```

`requireUrls` are substrings that must each turn up in the URL of a successful demo response: the dataset UUID, qualified table name or tile path your example claims to load. `minDataResponses` is how many responses of real data it takes, counting only status 200, since a 204 is the server saying there is no tile at that address. `requireColors` lists the fixed colours a page draws its own layers in (`["#4da3ff", "#ffd166"]` for the two-layer feature examples), and each must appear in the painted viewport, so a layer that silently stops drawing turns the build red. `minInkFraction` sets the minimum share of the crop that differs from its most common color. `minDistinctColors` sets a floor on unique colors. Unknown or missing keys fail before the browser even starts, so a typo is an error rather than a check that quietly does nothing.

The bar for a live example is simple: if it doesn't render against `demo.getgeolens.com` right now, it doesn't merge. A workflow example is held to whatever CI can genuinely run without a credential, plus a README that is straight about the steps it cannot.

## Running the verifier locally

```bash
npm init -y && npm install playwright@1.62.1 && npx playwright install chromium
python3 -m http.server 8000 &
node ci/verify-examples.mjs
node ci/check-first-map.mjs
node ci/check-tile-status.mjs
node ci/check-catalog-status.mjs
```

Use that exact Playwright version. The workflow pins it, and the paint check is calibrated against that browser build. To iterate on one example instead of running the whole sweep at the demo, set `ONLY`:

```bash
ONLY=maplibre/features.html node ci/verify-examples.mjs
```

To sweep the other engines as the scheduled run does, install them and name them in `BROWSERS`:

```bash
npx playwright install firefox webkit
BROWSERS=chromium,firefox,webkit node ci/verify-examples.mjs
```

For the Python examples and offline checks, install `jq` and run the following commands.

```bash
uv run ci/check-examples.py
uv run ci/check-sweeps.py
cd python
uv run analyze.py
uv run sdk-catalog.py
uv run dcat-harvest.py
uv run stories-dashboards.py
cd ..
uv run duckdb/query.py
```
