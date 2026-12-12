// Preflight for the demo content used by the examples.
//
// This preflight checks the catalog records and assets that the examples read.
// It checks saved IDs and tokens directly, and resolves the newer COPC and 3D
// Tiles samples by exact title because their public IDs are assigned on import.
// A demo reset can change these fixtures before any page code changes.
//
// ci/fixtures.json names each invariant so a failure points to the content
// that moved or was never deployed, before the browser sweep reports blanks.
//
// A demo outage exits 75; a changed fixture exits 1. Those need different
// fixes, so the caller can distinguish them without parsing the log.
//
// fixtures.json says what the demo must answer, rather than listing example
// files. The probe handles transient HTTP failures separately from a changed
// fixture, and prints the invariant it reached.
//
// Usage: node ci/check-fixtures.mjs
//   GEOLENS=https://demo.getgeolens.com    instance to probe
//   FIXTURE_TIMEOUT_MS=15000               per-request bound
//   FIXTURE_ATTEMPTS=3                     tries per request for transient failures
//   FIXTURE_DEADLINE_MS=180000             bound on the whole preflight, under the
//                                          step's timeout in verify.yml, so a hung
//                                          demo ends in this script's own verdict
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = (process.env.GEOLENS ?? "https://demo.getgeolens.com").replace(/\/+$/, "");
const DEMO_HOST = new URL(DEMO).host;
// Both knobs are validated the way verify-examples.mjs validates its manifest
// numbers: a typo becomes an error, not a zero timeout that aborts everything.
const knobText = (name) => `${name}=${process.env[name] ?? "default"}`;
const knob = (name, fallback, min) => {
  const raw = process.env[name];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value < min) {
    console.error(`${name}=${raw} is not a number of at least ${min}`);
    process.exit(2);
  }
  return value;
};
const TIMEOUT_MS = knob("FIXTURE_TIMEOUT_MS", 15000, 1000);
// The whole preflight also has one deadline, under the step's own timeout in
// verify.yml, so several probes that accept a connection and then hang still
// end in this script's "demo unavailable" verdict rather than in the runner
// killing the process with a generic timeout.
const DEADLINE = Date.now() + knob("FIXTURE_DEADLINE_MS", 180000, 10000);

const { fixtures } = JSON.parse(readFileSync(join(HERE, "fixtures.json"), "utf8"));

// One shared demo on the public internet answers the odd request with a 502
// or a timeout with nothing wrong at either end, and the browser sweep already
// retries a page once for the same reason. A network error, a timeout, a 5xx,
// a 429 or a 408 gets three attempts with a widening gap; any other 4xx gets
// one, since asking the same wrong question again does not help. When the
// attempts run out the failure is a TransportError, which the loop below
// files under "demo unavailable" rather than under a fixture: a 502 says
// nothing about whether the dataset moved. Everything else about a response,
// including a 404, is for the caller to judge.
const ATTEMPTS = knob("FIXTURE_ATTEMPTS", 3, 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class TransportError extends Error {}
const transient = (status) => status >= 500 || status === 429 || status === 408;
// `options` is merged into the fetch init, so a probe that needs a header (the
// export probe sends a Range) still gets the retries, the shared deadline and
// the transport-error classification above. A probe calling fetch directly
// gets none of that, and records the demo's one flaky minute as a fixture that
// moved.  The signal is set here and not overridable: the deadline is the
// whole point.
//
// `consume` is for a probe that has to read the body to reach its verdict.
// Headers arriving is not the same event as bytes arriving: a connection that
// resets after the status line fails inside the body read, which is a
// transport failure in every sense but happens after this function has already
// returned. Running it here puts it inside the attempt, so a reset body is
// retried and a body that never arrives ends up classified as transport rather
// than as a fixture that moved. Its return value is what get() hands back.
//
// A probe with no `consume` gets the Response, exactly as before, and reads the
// body afterwards at its own risk.
async function get(path, options = {}, consume = null) {
  const url = /^https?:\/\//i.test(path) ? path : `${DEMO}${path}`;
  let last;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const left = DEADLINE - Date.now();
    if (left <= 0) throw new TransportError(`the preflight's ${knobText("FIXTURE_DEADLINE_MS")} deadline passed before ${url} could be read`);
    try {
      const res = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, left)),
      });
      // Status classification is unchanged and happens first, so a 401 or a
      // 404 still returns on the first attempt for the caller to judge, and
      // only a transient status is retried. `consume` runs for the responses
      // that get past that, which are exactly the ones a caller would have
      // read the body of anyway.
      if (!transient(res.status)) return consume ? await consume(res) : res;
      last = new TransportError(`${url} answered ${res.status}`);
      // A Retry-After in seconds is the server naming its own gap.
      const after = Number(res.headers.get("retry-after"));
      if (attempt < ATTEMPTS && Number.isFinite(after) && after > 0) await sleep(Math.min(after, 30) * 1000);
    } catch (err) {
      last = err instanceof TransportError ? err : new TransportError(`${url} could not be read (${oneLine(err)})`);
    }
    if (attempt < ATTEMPTS && Date.now() < DEADLINE) {
      console.log(`  retrying ${path} after ${oneLine(last)} (attempt ${attempt} of ${ATTEMPTS})`);
      await sleep(Math.min(1000 * attempt, Math.max(0, DEADLINE - Date.now())));
    }
  }
  throw last;
}
// fetch() reports a DNS or connection failure as a bare "fetch failed" and puts
// what actually happened in .cause, which is the half worth printing.
const oneLine = (err) => String(err?.cause ?? err).split("\n")[0];

// The distinct exit. Everything below this line is a statement about a
// fixture; this one is a statement about the demo, and it says so, with its
// own exit code (75, EX_TEMPFAIL) so a caller can tell "come back later" from
// "someone has to edit this repo" without parsing the text.
function unavailable(why) {
  console.error(
    `public demo unavailable: ${why}\n` +
      `  No fixture verdict was reached and no example in this repo was evaluated, so this says nothing\n` +
      `  about whether the examples work. Check ${DEMO}/api/health and re-run when the demo is back.`,
  );
  process.exit(75);
}

let health;
try {
  const res = await get("/api/health");
  if (!res.ok) unavailable(`${DEMO}/api/health answered ${res.status}`);
  health = await res.json();
} catch (err) {
  unavailable(`${DEMO}/api/health could not be reached (${oneLine(err)})`);
}
console.log(`${DEMO} is healthy, GeoLens ${health.version ?? "(no version reported)"}`);

// A reseed recreates every showcase dataset and map under a new id with the
// same title, so when an id stops resolving the title usually still does.
// Looking it up turns "find the new ID" into the exact replacement, which is
// most of the work of repairing a reset. Best effort: a lookup that fails, or
// a title that matches none or several, falls back to the plain message.
const listings = new Map();
async function newIdFor(path, key, title) {
  try {
    if (!listings.has(path)) {
      listings.set(path, get(path).then((res) => (res.ok ? res.json() : {})).then((body) => body?.[key]));
    }
    const entries = await listings.get(path);
    if (!Array.isArray(entries)) return null;
    const matches = entries.filter((entry) => entry && (entry.title ?? entry.name) === title);
    return matches.length === 1 ? matches[0].id ?? null : null;
  } catch {
    // A lookup that fails must never cost the verdict it was meant to improve.
    return null;
  }
}
const replaceHint = (oldId, newId) =>
  newId
    ? `Collection ${newId} now has that title: replace ${oldId} with ${newId} across the repo (grep -rl ${oldId}).`
    : `Find the new ID at ${DEMO}/api/collections and replace ${oldId} across the repo (grep -rl ${oldId}).`;

async function checkCollection(name, fx, notes, problems) {
  const res = await get(`/api/collections/${fx.collection}`);
  if (res.status === 404) {
    const moved = await newIdFor("/api/collections?limit=200", "collections", fx.title);
    problems.push(
      `fixture ${name} no longer resolves on the demo (404): the demo was probably reset. ` +
        replaceHint(fx.collection, moved),
    );
    return;
  }
  if (!res.ok) {
    problems.push(`fixture ${name}: /api/collections/${fx.collection} answered ${res.status}, so nothing about this dataset could be checked.`);
    return;
  }
  const collection = await res.json();
  notes.push(`itemType ${collection.itemType}`);
  // A title that changed under a live ID is the quieter half of a reset: the
  // requests all still work, and the examples now describe someone else's data.
  if (collection.title !== fx.title) {
    problems.push(
      `fixture ${name}: ${fx.collection} is now titled "${collection.title}", not "${fx.title}". ` +
        `The ID still resolves, but to a different dataset than the examples describe.`,
    );
  }
  if (fx.itemType && collection.itemType !== fx.itemType) {
    problems.push(
      `fixture ${name}: ${fx.collection} is itemType "${collection.itemType}", not "${fx.itemType}". ` +
        `The examples read it as ${fx.itemType} data and will not render it as anything else.`,
    );
  }

  if (fx.minNumberMatched === undefined && !fx.geometryType) return;
  const items = await get(`/api/collections/${fx.collection}/items?limit=1`);
  if (!items.ok) {
    problems.push(`fixture ${name}: the collection resolves but /items answered ${items.status}, so the examples get no features.`);
    return;
  }
  const body = await items.json();
  const matched = body.numberMatched;
  const geometry = body.features?.[0]?.geometry?.type ?? null;
  notes.push(`${matched} features`, geometry ?? "no geometry");
  if (fx.minNumberMatched !== undefined && !(matched >= fx.minNumberMatched)) {
    problems.push(
      `fixture ${name}: /items matches ${matched} feature(s), expected at least ${fx.minNumberMatched}. ` +
        `The dataset is still there and has been reloaded with different data.`,
    );
  }
  if (fx.geometryType && geometry !== fx.geometryType) {
    problems.push(
      `fixture ${name}: features are ${geometry ?? "missing geometry"}, not ${fx.geometryType}. ` +
        `The dataset was reloaded with different geometry, and the examples were written against the old one.`,
    );
  }

  // A collection-wide count says nothing about one view of it. An example
  // that opens on a particular bbox and expects a number of pages there names
  // that bbox, and the preflight asks the same question the page will.
  if (fx.view) {
    if (!Array.isArray(fx.view.bbox) || fx.view.bbox.length !== 4 || typeof fx.view.minNumberMatched !== "number") {
      problems.push(`fixture ${name}: view needs a 4-number bbox and a numeric minNumberMatched in ci/fixtures.json; this is a fixtures.json mistake, not the demo.`);
      return;
    }
    const bbox = fx.view.bbox.join(",");
    const inView = await get(`/api/collections/${fx.collection}/items?bbox=${bbox}&limit=1`);
    if (!inView.ok) {
      problems.push(`fixture ${name}: /items?bbox=${bbox} answered ${inView.status}, so the view the example opens on could not be checked.`);
      return;
    }
    const n = (await inView.json()).numberMatched;
    notes.push(`${n} in the ${fx.view.name ?? "opening"} view`);
    if (!(n >= fx.view.minNumberMatched)) {
      problems.push(
        `fixture ${name}: /items?bbox=${bbox} matches ${n} feature(s), expected at least ${fx.view.minNumberMatched} ` +
          `(${fx.view.why ?? "the example depends on that many in its opening view"}). The data moved, not the example.`,
      );
    }
  }
}

async function checkAssetByTitle(name, fx, notes, problems) {
  const spec = fx.assetByTitle;
  if (!["copc", "tiles3d"].includes(spec.kind) || !Number.isInteger(spec.sizeBytes) || spec.sizeBytes < 1 ||
      !spec.recordType || (spec.kind === "tiles3d" && (!Number.isInteger(spec.tiles) || spec.tiles < 1))) {
    problems.push(`fixture ${name}: assetByTitle needs a known kind, recordType, positive sizeBytes and (for tiles3d) tile count.`);
    return;
  }
  const search = await get(
    `/api/collections/datasets/items?q=${encodeURIComponent(fx.title)}&limit=100`,
    {},
    async (res) => ({ status: res.status, body: res.ok ? await res.json() : null }),
  );
  if (search.status !== 200) {
    problems.push(`fixture ${name}: catalog search answered ${search.status}, so its public dataset could not be checked.`);
    return;
  }
  const matches = search.body.features.filter((item) => item.properties?.title === fx.title);
  if (matches.length !== 1) {
    problems.push(`fixture ${name}: expected one public catalog record titled "${fx.title}", found ${matches.length}.`);
    return;
  }

  const id = matches[0].id;
  const detail = await get(`/api/datasets/${id}`, {}, async (res) => ({ status: res.status, body: res.ok ? await res.json() : null }));
  if (detail.status !== 200 || detail.body.record_type !== spec.recordType) {
    problems.push(`fixture ${name}: dataset ${id} answered ${detail.status} with type ${detail.body?.record_type ?? "unknown"}, expected ${spec.recordType}.`);
    return;
  }
  const asset = detail.body[spec.kind === "copc" ? "pointcloud" : "tileset"];
  if (!asset?.url || asset.size_bytes !== spec.sizeBytes) {
    problems.push(`fixture ${name}: dataset ${id} has no ${spec.kind} asset of ${spec.sizeBytes} bytes.`);
    return;
  }
  const assetUrl = new URL(asset.url, DEMO);
  if (assetUrl.host !== DEMO_HOST || !assetUrl.pathname.startsWith(`/api/datasets/${id}/`)) {
    problems.push(`fixture ${name}: the ${spec.kind} asset URL does not belong to this dataset on the demo.`);
    return;
  }

  if (spec.kind === "copc") {
    const response = await get(assetUrl.href, { headers: { Range: "bytes=0-3" } }, async (res) => ({
      status: res.status,
      range: res.headers.get("content-range"),
      bytes: new Uint8Array(await res.arrayBuffer()),
    }));
    if (response.status !== 206 || response.range !== `bytes 0-3/${spec.sizeBytes}` ||
        new TextDecoder().decode(response.bytes) !== "LASF") {
      problems.push(`fixture ${name}: COPC byte range did not return 206, Content-Range bytes 0-3/${spec.sizeBytes}, and LASF magic.`);
      return;
    }
    notes.push(`COPC ${id}: ${spec.sizeBytes} bytes, ranged LASF`);
    return;
  }

  const response = await get(assetUrl.href, {}, async (res) => ({ status: res.status, body: res.ok ? await res.json() : null }));
  const children = response.body?.root?.children;
  if (response.status !== 200 || response.body?.asset?.version !== "1.1" || children?.length !== spec.tiles) {
    problems.push(`fixture ${name}: 3D Tiles manifest did not return version 1.1 with ${spec.tiles} child tiles.`);
    return;
  }
  for (const child of children) {
    const uri = child.content?.uri;
    if (typeof uri !== "string" || !uri.endsWith(".glb")) {
      problems.push(`fixture ${name}: a building tile has no GLB URI.`);
      return;
    }
    const glbUrl = new URL(uri, assetUrl);
    if (glbUrl.host !== DEMO_HOST || !glbUrl.pathname.startsWith(`/api/datasets/${id}/tiles3d/`)) {
      problems.push(`fixture ${name}: building tile ${uri} points outside this dataset.`);
      return;
    }
    const glb = await get(glbUrl.href, {}, async (res) => ({
      status: res.status,
      type: res.headers.get("content-type")?.split(";")[0]?.toLowerCase(),
      magic: new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()).slice(0, 4)),
    }));
    if (glb.status !== 200 || glb.type !== "model/gltf-binary" || glb.magic !== "glTF") {
      problems.push(`fixture ${name}: building tile ${uri} did not return a model/gltf-binary GLB.`);
      return;
    }
  }
  notes.push(`3D Tiles ${id}: all ${spec.tiles} GLBs served`);
}

async function checkTile(name, kind, tile, notes, problems) {
  const path = `${tile.path}${tile.probe}`;
  const res = await get(path);
  if (!res.ok) {
    problems.push(
      `fixture ${name}: the ${kind} tile ${path} answered ${res.status}, over the middle of the dataset ` +
        `where a tile must exist. The demo was probably reset. Check ${DEMO}/api/collections and replace ` +
        `${tile.grep} across the repo (grep -rl ${tile.grep}).`,
    );
    return;
  }
  // 204 is GeoLens saying there is no tile at this address, which it also
  // answers for a dataset that is gone. The probe sits in the middle of the
  // footprint, so here it means the data is missing rather than the tile.
  if (res.status === 204) {
    problems.push(
      `fixture ${name}: the ${kind} tile ${path} answered 204, so the demo has no tile in the middle of ` +
        `this dataset. Check ${DEMO}/api/collections and replace ${tile.grep} across the repo (grep -rl ${tile.grep}).`,
    );
    return;
  }
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const bytes = (await res.arrayBuffer()).byteLength;
  notes.push(`${kind} tile ${type} ${bytes}B`);
  if (!tile.contentTypes.includes(type)) {
    problems.push(
      `fixture ${name}: the ${kind} tile ${path} came back as "${type}", not one of ${tile.contentTypes.join(", ")}. ` +
        `A map library hands that to its decoder and draws nothing.`,
    );
    // Body length rather than status alone: this repo's whole premise is that
    // 200 is a claim. An empty body is a 200 carrying no map.
  } else if (bytes === 0) {
    problems.push(`fixture ${name}: the ${kind} tile ${path} answered 200 with an empty body, so it carries no data to draw.`);
  }
}

async function checkSharedMap(name, fx, notes, problems) {
  const { token, layers: expected } = fx.sharedMap;
  const res = await get(`/api/maps/shared/${token}`);
  if (res.status === 404) {
    problems.push(
      `fixture ${name}: the shared map token no longer resolves (404): the demo's share link was rotated. ` +
        `Mint a new one from the map's Share dialog and replace ${token} across the repo (grep -rl ${token}).`,
    );
    return;
  }
  if (!res.ok) {
    problems.push(`fixture ${name}: /api/maps/shared/${token} answered ${res.status}, so the embedded map could not be checked.`);
    return;
  }
  const map = await res.json();
  const layers = Array.isArray(map.layers) ? map.layers.length : null;
  notes.push(`shared map "${map.name}"`, `${layers} layers`);
  if (map.name !== fx.title) {
    problems.push(`fixture ${name}: the shared map is now named "${map.name}", not "${fx.title}". The token points at a different map.`);
  }
  // The layer count, server-side. embed/iframe.html frames a map GeoLens
  // styles itself, so the browser sweep can prove the frame loaded and its
  // tiles flowed but cannot see inside it — this is the only place the count
  // the page and the README both quote is actually checked.
  if (layers !== expected) {
    problems.push(
      `fixture ${name}: the shared map carries ${layers} layer(s), not ${expected}. ` +
        `embed/iframe.html and the README both describe it by that count, and the iframe cannot be read from outside.`,
    );
  }
}

// The gallery's "See what GeoLens itself builds" list links saved maps by
// UUID. They are links, not examples, so nothing in the browser sweep opens
// them, and a reset that drops or renames one leaves the gallery pointing at a
// 404 with every check green. An anonymous GET on /api/maps/{id} is the
// question a reader's click asks: the app's /maps/{id} page reads that route.
// GeoLens answers 404 to an anonymous caller for a map that is gone and for
// one that is merely not public (backend _check_map_read_access), so one
// status covers both causes and the message names both.
//
// The fixture is also held against index.html itself. This loop only probes
// the IDs fixtures.json lists, so a UUID edited in the gallery without the
// fixture following it would stay green here, and ci/check-links.py leaves
// the demo host alone on purpose. Both directions are fixtures.json mistakes,
// not the demo, and are reported that way.
async function checkMaps(name, fx, notes, problems) {
  let gallery;
  try {
    gallery = readFileSync(join(HERE, "..", "index.html"), "utf8");
  } catch (err) {
    problems.push(`fixture ${name}: index.html could not be read (${oneLine(err)}), so its map links were not compared to ci/fixtures.json.`);
  }
  if (gallery !== undefined) {
    const linked = new Set([...gallery.matchAll(/https?:\/\/[^/"'\s]+\/maps\/([0-9a-f-]{36})\b/g)].map((m) => m[1]));
    const listed = new Set(fx.maps.map((m) => m.id));
    for (const id of linked) {
      if (!listed.has(id)) {
        problems.push(
          `fixture ${name}: index.html links map ${id}, which ci/fixtures.json does not list under ${name}.maps, so ` +
            `it was never probed. Add it there with the name ${DEMO}/api/maps/${id} reports; this is a fixtures.json mistake, not the demo.`,
        );
      }
    }
    for (const { id, title } of fx.maps) {
      if (!linked.has(id)) {
        problems.push(
          `fixture ${name}: ci/fixtures.json lists map ${id} ("${title}") that index.html no longer links. ` +
            `Drop it from ${name}.maps or restore the link; this is a fixtures.json mistake, not the demo.`,
        );
      }
    }
  }
  for (const { title, id } of fx.maps) {
    const res = await get(`/api/maps/${id}`);
    if (res.status === 404) {
      const moved = await newIdFor("/api/maps/?limit=100", "maps", title);
      problems.push(
        `fixture ${name}: map ${id} ("${title}") no longer resolves anonymously (404): the demo was reset, ` +
          `or the map stopped being public. ` +
          (moved
            ? `Map ${moved} now carries that name: replace ${id} with ${moved} across the repo (grep -rl ${id}).`
            : `Check ${DEMO}/maps; if it is gone, replace ${id} across the repo ` +
              `(grep -rl ${id}); if it went private, make it public again or drop the link.`),
      );
      continue;
    }
    if (!res.ok) {
      problems.push(`fixture ${name}: /api/maps/${id} answered ${res.status}, so "${title}" could not be checked.`);
      continue;
    }
    const map = await res.json();
    notes.push(`"${map.name}" ${map.layer_count ?? "?"} layers`);
    // Same quiet failure as a dataset title changing under a live ID: the
    // link works and lands on someone else's map.
    if (map.name !== title) {
      problems.push(
        `fixture ${name}: map ${id} is now named "${map.name}", not "${title}". ` +
          `The ID still resolves, but to a different map than the gallery describes (grep -rl ${id}).`,
      );
    }
  }
}

// Stories are linked from the gallery by UUID and one is framed by
// embed/story.html. The embed frame reads the story with an anonymous
// GET /api/stories/{id}, so that is the probe, and it answers 404 for a story
// that is gone and for one that is no longer public. Both pages are held
// against the fixture, as the maps are: an id edited in a page without the
// fixture following it would otherwise stay green.
async function checkStories(name, fx, notes, problems) {
  let gallery, embed;
  try {
    gallery = readFileSync(join(HERE, "..", "index.html"), "utf8");
    embed = readFileSync(join(HERE, "..", "embed", "story.html"), "utf8");
  } catch (err) {
    gallery = undefined;
    problems.push(`fixture ${name}: index.html or embed/story.html could not be read (${oneLine(err)}), so their story ids were not compared to ci/fixtures.json.`);
  }
  if (gallery !== undefined) {
    const linked = new Set([...gallery.matchAll(/https?:\/\/[^/"'\s]+\/stories\/([0-9a-f-]{36})\b/g)].map((m) => m[1]));
    const listed = new Set(fx.stories.map((s) => s.id));
    for (const id of linked) {
      if (!listed.has(id)) {
        problems.push(`fixture ${name}: index.html links story ${id}, which ci/fixtures.json does not list under ${name}.stories, so it was never probed; this is a fixtures.json mistake, not the demo.`);
      }
    }
    for (const { id, title } of fx.stories) {
      if (!linked.has(id)) {
        problems.push(`fixture ${name}: ci/fixtures.json lists story ${id} ("${title}") that index.html no longer links; this is a fixtures.json mistake, not the demo.`);
      }
    }
    const framed = fx.stories.filter((s) => s.embed);
    if (framed.length !== 1) {
      problems.push(`fixture ${name}: exactly one story must be marked "embed", found ${framed.length}.`);
    } else if (!embed.includes(`const STORY_ID = "${framed[0].id}"`)) {
      problems.push(`fixture ${name}: embed/story.html does not frame story ${framed[0].id} ("${framed[0].title}"); this is a fixtures.json mistake, not the demo.`);
    }
  }
  for (const { title, id, chapters } of fx.stories) {
    const res = await get(`/api/stories/${id}`);
    if (res.status === 404) {
      const moved = await newIdFor("/api/stories/?limit=100", "stories", title);
      problems.push(
        `fixture ${name}: story ${id} ("${title}") no longer resolves anonymously (404): the demo was reseeded, ` +
          `or the story was unpublished. ` +
          (moved
            ? `Story ${moved} now carries that title: replace ${id} with ${moved} across the repo (grep -rl ${id}).`
            : `Check ${DEMO}/maps?type=stories; if it is gone, replace ${id} across the repo (grep -rl ${id}).`),
      );
      continue;
    }
    if (!res.ok) {
      problems.push(`fixture ${name}: /api/stories/${id} answered ${res.status}, so "${title}" could not be checked.`);
      continue;
    }
    const story = await res.json();
    const count = story.document?.chapters?.length;
    notes.push(`"${story.title}" ${count ?? "?"} chapters`);
    if (story.title !== title) {
      problems.push(`fixture ${name}: story ${id} is now titled "${story.title}", not "${title}". The ID still resolves, to a different story than the page describes (grep -rl ${id}).`);
    } else if (story.visibility !== "public") {
      problems.push(`fixture ${name}: story "${title}" is ${story.visibility}, not public, so the embed frame cannot show it.`);
    } else if (count !== chapters) {
      problems.push(`fixture ${name}: story "${title}" has ${count} chapters, not ${chapters}; the gallery text quotes that count.`);
    }
  }
}

async function checkSearch(name, fx, notes, problems) {
  const { q, limit, recordType } = fx.search;
  // search/catalog.html asks the OGC Records route rather than /api/search/
  // (which only sends CORS from GeoLens 1.14.1) with the same q, and draws the
  // first hit unfiltered. Probe that route too, and require the same dataset first
  // with a vector_tiles distribution, or the page loads a different layer
  // than its manifest entry names.
  const records = await get(`/api/collections/datasets/items?q=${encodeURIComponent(q)}&limit=10`);
  if (!records.ok) {
    problems.push(`fixture ${name}: /api/collections/datasets/items?q= answered ${records.status}, so search/catalog.html's query could not be checked.`);
  } else {
    const first = ((await records.json()).features ?? [])[0];
    const tiles = (first?.properties?.distributions ?? []).find((d) => d.type === "vector_tiles");
    if (!first || first.id !== fx.collection) {
      problems.push(
        `fixture ${name}: the Records query "${q}" now ranks ${first?.id ?? "nothing"} ("${first?.properties?.title ?? ""}") first, ` +
          `not ${fx.collection}. search/catalog.html draws the first hit, so it opens on a different dataset.`,
      );
    } else if (!tiles) {
      problems.push(`fixture ${name}: the first Records hit for "${q}" advertises no vector_tiles distribution, so search/catalog.html has nothing to draw on load.`);
    } else {
      notes.push(`records "${q}" → ${fx.collection} first, with vector tiles`);
    }
  }
  const res = await get(`/api/search/datasets/?q=${encodeURIComponent(q)}&limit=${limit}`);
  if (!res.ok) {
    problems.push(`fixture ${name}: /api/search/datasets/ answered ${res.status}, so the catalog search could not be checked.`);
    return;
  }
  const body = await res.json();
  const hits = (body.features ?? []).filter((f) => f.properties?.record_type === recordType);
  notes.push(`search "${q}" → ${hits.length} ${recordType} hit(s)`);
  if (hits.length === 0) {
    problems.push(
      `fixture ${name}: searching "${q}" returns no ${recordType} at all. python/sdk-catalog.py picks its ` +
        `dataset from this search and exits when it comes back empty.`,
    );
  } else if (hits[0].id !== fx.collection) {
    problems.push(
      `fixture ${name}: searching "${q}" now ranks ${hits[0].id} ("${hits[0].properties?.title}") first, ` +
        `not ${fx.collection}. python/sdk-catalog.py takes the first hit, so it is describing a different dataset.`,
    );
  }
}

const problems = [];
// STAC search over the view stac/browse.html opens on. The page draws the
// item that covers the map centre with the tightest footprint, so the probe
// picks the same item and fetches one tile of its raster_tiles asset at the
// centre. A reset that leaves the STAC catalog empty over New York, or an
// item without a drawable asset, reads as a fixture change here rather than
// as a blank map in the sweep.
async function checkStac(name, fx, notes, problems) {
  const { bbox, center, minItems, probe } = fx.stac;
  // Walk the search the way the page does: every rel=next up to the page's
  // own cap, so the item chosen here is the item the page will draw.
  const items = [];
  const seen = new Set();
  let url = `${DEMO}/api/stac/search?bbox=${bbox.join(",")}&limit=20`;
  const visited = new Set();
  while (url && items.length < 100) {
    if (visited.has(url)) { problems.push(`fixture ${name}: /api/stac/search repeats a next link (${url}).`); return; }
    visited.add(url);
    const res = await get(url);
    if (!res.ok) {
      problems.push(`fixture ${name}: ${url} answered ${res.status}, so the STAC example's opening view could not be checked.`);
      return;
    }
    const page = await res.json();
    // Same budget as the page: fresh items are sliced to what still fits,
    // so a page that crosses the cap ranks the same items the browser holds.
    for (const f of page.features ?? []) {
      if (items.length >= 100) break;
      f._base = res.url || url;
      const k = JSON.stringify([f.collection ?? "", f.id]);
      if (!seen.has(k)) { seen.add(k); items.push(f); }
    }
    const next = page.links?.find((l) => l.rel === "next")?.href;
    url = next ? new URL(next, res.url || url).href : null;
  }
  notes.push(`${items.length} STAC item(s) over the opening view`);
  if (items.length < minItems) {
    problems.push(
      `fixture ${name}: /api/stac/search?bbox=${bbox.join(",")} returned ${items.length} item(s), expected at least ${minItems} ` +
        `(${fx.stac.why ?? "the STAC example opens here"}). The catalog moved, not the example.`,
    );
    return;
  }
  // The same ranking as stac/browse.html: does the item's geometry (bbox
  // when it has none) cover the map centre, tightest footprint first.
  const flat = (b) => (!Array.isArray(b) || b.length < 4 || !b.every(Number.isFinite) ? null : b.length === 6 ? [b[0], b[1], b[3], b[4]] : b);
  const width = (w, e) => (w <= e ? e - w : e + 360 - w);
  const coversBbox = (b) => { const f = flat(b); if (!f) return false; const [w, s, e, n] = f; const inLng = w <= e ? w <= center[0] && center[0] <= e : center[0] >= w || center[0] <= e; return inLng && s <= center[1] && center[1] <= n; };
  // Each edge takes the short arc (an edge 170 → -170 crosses the dateline), and the centre is tested in every world copy.
  const unwrap = (ring) => { const out = []; let prev = null, prevRaw = null, prevY = null, offset = 0; for (const [x0, y] of ring) { let x = x0 + offset; const worldEdge = prev !== null && Math.abs(x0 - prevRaw) >= 360 && y === prevY; if (prev !== null && !worldEdge) { while (x - prev > 180) { x -= 360; offset -= 360; } while (x - prev < -180) { x += 360; offset += 360; } } out.push([x, y]); prev = x; prevRaw = x0; prevY = y; } return out; }; // a horizontal edge of 360° spans the world on purpose; one that changes latitude runs along the meridian
  const planar = (ring, lng, lat) => { let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside; } return inside; };
  const inRing = (ring) => { const r = unwrap(ring); return [center[0], center[0] + 360, center[0] - 360].some((x) => planar(r, x, center[1])); };
  const inPolygon = (rings) => rings.length > 0 && inRing(rings[0]) && !rings.slice(1).some(inRing);
  const geometryCovers = (g) => g?.type === "Polygon" ? inPolygon(g.coordinates ?? []) : g?.type === "MultiPolygon" ? (g.coordinates ?? []).some(inPolygon) : g?.type === "GeometryCollection" ? (g.geometries ?? []).some(geometryCovers) : false;
  const covers = (i) => (i.geometry ? geometryCovers(i.geometry) : coversBbox(i.bbox));
  const area = (b) => { const f = flat(b); if (!f) return Infinity; const [w, s, e, n] = f; return width(w, e) * (n - s); };
  // Covering items first, tightest first, then the rest by area: the page's
  // sort, so the fixture probes the item the page will draw even when
  // nothing contains the exact centre.
  const pick = [...items].sort((a, b) => covers(b) - covers(a) || area(a.bbox) - area(b.bbox))[0];
  if (!pick) {
    problems.push(`fixture ${name}: the search returned nothing to rank over ${center.join(",")}, so the example has nothing to draw on load.`);
    return;
  }
  // Same resolution rules as the page: a relative asset href is relative to
  // the item's self link, itself relative to the response the item came in.
  let href = pick.assets?.raster_tiles?.href;
  if (typeof href === "string" && /^https?:\/\//i.test(href)) href = href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
  if (typeof href === "string" && !/^https?:\/\//i.test(href)) {
    try {
      const self = pick.links?.find((l) => l.rel === "self")?.href;
      const base = self ? new URL(self, pick._base).href : pick._base;
      href = new URL(href, base).href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
    } catch { href = null; }
  }
  if (typeof href !== "string" || !/^https?:\/\//i.test(href)) {
    problems.push(`fixture ${name}: "${pick.properties?.title ?? pick.id}" covers the centre but advertises no http raster_tiles asset, so the example draws nothing.`);
    return;
  }
  // The browser sweep only counts responses from the demo host, so an asset
  // served from anywhere else would pass here and fail there.
  if (new URL(href).host !== DEMO_HOST) {
    problems.push(`fixture ${name}: "${pick.properties?.title ?? pick.id}" serves its raster_tiles from ${new URL(href).host}, not ${DEMO_HOST}; the sweep would not count those tiles.`);
    return;
  }
  const [z, x, y] = probe.split("/");
  const tile = await get(href.replace("{z}", z).replace("{x}", x).replace("{y}", y));
  const type = tile.headers.get("content-type") ?? "";
  const bytes = tile.status === 200 ? (await tile.arrayBuffer()).byteLength : 0;
  if (tile.status !== 200 || !type.startsWith("image/") || bytes === 0) {
    problems.push(
      `fixture ${name}: tile ${probe} of "${pick.properties?.title ?? pick.id}" answered ${tile.status} ${type} ${bytes}B, ` +
        `so the STAC example paints nothing over its opening view.`,
    );
    return;
  }
  notes.push(`"${pick.properties?.title ?? pick.id}" tile ${probe} ${type} ${bytes}B`);
}

// duckdb/query.py does not fetch this export, it ranges into it: DuckDB reads
// the Parquet footer and then only the columns a query names. That needs three
// things the items probe above says nothing about: the route answering an
// anonymous caller, a Content-Length to range into, and 206 on a Range header.
//
// Two of those are invariants and the third is not, which is the whole design
// of this probe. Anonymous access and the file actually being Parquet decide
// whether the example can work at all. Ranges only decide what a read costs.
//
// Ranges are reported and never asserted because GeoLens is entitled to
// decline one. A leading bare Range is honoured even on an export it has never
// built (geolens#1585), so a 200 here is not "the artifact is cold": it is
// GeoLens serving the whole file rather than the range, which it may do for an
// artifact being rebuilt or contended for. Failing the build on that would
// make green depend on which minute the job ran.
//
// Worth keeping separate from the reason duckdb/query.py sometimes streams the
// whole file, which is a different mechanism: DuckDB needs a Content-Length
// off HEAD before it will address ranges at all, and a cold artifact answers
// HEAD without one. Same symptom, two unrelated causes.
//
// The request costs four bytes either way: ask for the first four, and read
// only four off the body when the answer is a 200 that ignored the Range
// header. A Parquet file opens and closes with the same magic, so the head is
// as good as the footer here and needs no length to address.
async function checkExport(name, fx, notes, problems) {
  // `export` is one probe or a list of them: the subway lines serve both the
  // parquet export duckdb/query.py ranges into and the pmtiles export
  // maplibre/pmtiles.html documents cutting its committed file from.
  for (const ex of Array.isArray(fx.export) ? fx.export : [fx.export]) {
    await checkOneExport(name, fx, ex, notes, problems);
  }
}

async function checkOneExport(name, fx, ex, notes, problems) {
  const { format, contentType, magic } = ex;
  const path = `/api/datasets/${fx.collection}/export?format=${format}`;
  // Through get(), so a 502 on the demo's one bad minute is retried and then
  // filed as "demo unavailable" rather than as this fixture having moved. The
  // callback runs inside the attempt, so a body that resets before four bytes
  // arrive is retried too, rather than being reported as the export having
  // changed format.
  const res = await get(
    path,
    { headers: { Range: `bytes=0-${magic.length - 1}` } },
    async (response) => {
      const seen = {
        status: response.status,
        type: (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase(),
        opening: null,
      };
      // Only the responses that carry the bytes this probe is here to read.
      // A 401 or a 404 is the caller's to classify and has no body worth
      // reading, and reading one would be an error this loop would retry.
      if (response.status !== 206 && response.status !== 200) return seen;

      // Four bytes off the stream, then hang up. On a 206 that is the whole
      // body; on a 200 it stops a 3.3 MB download that nothing here needs.
      // Anything thrown in here counts as a transient and is retried.
      const reader = response.body.getReader();
      const head = new Uint8Array(magic.length);
      let filled = 0;
      try {
        while (filled < magic.length) {
          const { value, done } = await reader.read();
          if (done) break;
          const take = Math.min(value.length, magic.length - filled);
          head.set(value.subarray(0, take), filled);
          filled += take;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      // A body that ended early is not a verdict about the file, it is a read
      // that did not finish. Throwing sends it back through the retry.
      if (filled < magic.length) {
        throw new TransportError(
          `${DEMO}${path} sent ${filled} of the first ${magic.length} bytes before the body ended`,
        );
      }
      seen.opening = new TextDecoder().decode(head);
      return seen;
    },
  );
  if (res.status === 401 || res.status === 403) {
    problems.push(
      `fixture ${name}: the ${format} export answered ${res.status} to an anonymous caller ` +
        `(${ex.why ?? "an example reads this export anonymously"}). The dataset stopped ` +
        `being public, or the export route stopped serving anonymous callers. DuckDB reports ` +
        `this one as "HTTP 0 Internal Server Error" and GDAL as "Could not open GDAL dataset", ` +
        `so it is worth catching here instead.`,
    );
    return;
  }
  if (res.status !== 206 && res.status !== 200) {
    problems.push(
      `fixture ${name}: the ${format} export answered ${res.status} ` +
        `(${ex.why ?? "an example reads this export anonymously"}).`,
    );
    return;
  }

  // Normalized both sides, the way checkTile does it: media types are
  // case-insensitive per RFC 9110, and an intermediary is free to hand back
  // "Application/Vnd.Apache.Parquet; charset=binary".
  const { type, opening } = res;
  if (type !== contentType.toLowerCase()) {
    problems.push(`fixture ${name}: the ${format} export is served as "${type}", not "${contentType}".`);
  }
  if (opening !== magic) {
    problems.push(
      `fixture ${name}: the ${format} export opens with ${JSON.stringify(opening)}, not ` +
        `${JSON.stringify(magic)}, so it is not the file format the route claims. ` +
        `The examples asking for it are the ones that write ${ex.grep} ` +
        `(grep -rl "${ex.grep}").`,
    );
  }
  const ranged = res.status === 206 ? "ranged" : "range declined, whole file offered";
  notes.push(`${format} export ${ranged}, ${type}`);
}

const KNOWN = ["collection", "assetByTitle", "stac", "vectorTile", "rasterTile", "sharedMap", "maps", "stories", "search", "export"];
const transport = [];
for (const [name, fx] of Object.entries(fixtures)) {
  const notes = [];
  const before = problems.length;
  const transportBefore = transport.length;
  // A fixture that names no probe this script understands would otherwise
  // pass by saying nothing. A misspelled key is an error, not an OK.
  if (!KNOWN.some((k) => fx[k])) {
    problems.push(`fixture ${name} declares none of ${KNOWN.join("/")}, so nothing was probed for it; check the key names in ci/fixtures.json.`);
  }
  try {
    if (fx.collection) await checkCollection(name, fx, notes, problems);
    if (fx.assetByTitle) await checkAssetByTitle(name, fx, notes, problems);
    if (fx.stac) await checkStac(name, fx, notes, problems);
    if (fx.vectorTile) await checkTile(name, "vector", fx.vectorTile, notes, problems);
    if (fx.rasterTile) await checkTile(name, "raster", fx.rasterTile, notes, problems);
    if (fx.sharedMap) await checkSharedMap(name, fx, notes, problems);
    if (fx.maps) await checkMaps(name, fx, notes, problems);
    if (fx.stories) await checkStories(name, fx, notes, problems);
    if (fx.search) await checkSearch(name, fx, notes, problems);
    if (fx.export) await checkExport(name, fx, notes, problems);
  } catch (err) {
    // A response that never came, kept failing, or was not JSON is the demo
    // (or the path to it) misbehaving, not the catalog moving. It goes on the
    // transport list, and only a fixture-shaped problem gets the "IDs moved"
    // footer.
    if (err instanceof TransportError || err instanceof SyntaxError || err?.name === "TimeoutError") {
      transport.push(`fixture ${name}: ${oneLine(err)}`);
    } else {
      problems.push(`fixture ${name}: a probe never completed (${oneLine(err)}), so this fixture is unverified.`);
    }
  }
  const state = problems.length > before ? "FAIL" : transport.length > transportBefore ? "UNREACHED" : "OK";
  console.log(`${name}: ${state} ${notes.join(", ")}`.trimEnd());
}

if (problems.length > 0) {
  console.error(
    `\nFIXTURE PREFLIGHT FAILED (${problems.length} problem(s)):\n` +
      problems.map((p) => `  - ${p}`).join("\n") +
      (transport.length > 0 ? `\n  and ${transport.length} probe(s) never got a usable answer:\n` + transport.map((t) => `  - ${t}`).join("\n") : "") +
      `\n\nThe demo catalog no longer matches these fixtures. Check whether the required content was\n` +
      `deployed or changed before treating this as a page-rendering failure.`,
  );
  process.exit(1);
}
if (transport.length > 0) {
  unavailable(`${transport.length} probe(s) got no usable answer after ${ATTEMPTS} attempts each:\n  - ${transport.join("\n  - ")}`);
}
console.log(`\nAll ${Object.keys(fixtures).length} demo fixtures in ci/fixtures.json still hold on ${DEMO}.`);
