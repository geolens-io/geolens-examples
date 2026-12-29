// Force tile failures without sending traffic to the demo. Wait for MapLibre
// events because a network response can arrive well before the tile is ready.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://localhost:8000";
const headers = { "access-control-allow-origin": "*" };
const browser = await chromium.launch();

async function settled(page, source) {
  // A failed tile can make isSourceLoaded true before the next frame
  // requests its parent. Wait for that fallback before counting retries.
  // A 404 can complete without scheduling another render.
  await page.waitForFunction(source => window.testMap.isSourceLoaded(source), source);
  await page.evaluate(() => {
    window.idle = false;
    window.testMap.once("idle", () => { window.idle = true; });
    window.testMap.triggerRepaint();
  });
  await page.waitForFunction(source => window.idle && window.testMap.isSourceLoaded(source), source);
}

async function check(name, source) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const url = `${base}/maplibre/${name}.html`;
  const clusters = source === "clusters";
  await page.route(url, async route => {
    const response = await route.fetch();
    const html = await response.text();
    const marker = "map.addControl(";
    assert.ok(html.includes(marker), "Could not attach the MapLibre tile observer");
    const observer = `
      window.testMap = map;
      window.loadedTiles = 0;
      map.on("sourcedata", ({ sourceId, tile }) => {
        if (sourceId === "${source}" && tile?.state === "loaded") window.loadedTiles++;
      });
    `;
    await route.fulfill({ response, body: html.replace(marker, observer + marker) });
  });

  await page.route("**/api/collections/**", route => {
    if (!clusters) return route.fulfill({ headers, json: { links: [] } });
    const offset = new URL(route.request().url()).searchParams.get("offset");
    const feature = { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [55, 19] } };
    const links = offset === "1" ? [] : [{ rel: "next", href: "?offset=1" }];
    return route.fulfill({ headers, json: { type: "FeatureCollection", numberMatched: 2, features: [feature], links } });
  });

  const requests = [];
  const release = Promise.withResolvers();
  const recovery = Promise.withResolvers();
  let mode = clusters ? "all" : "partial";
  await page.route(source === "dem" ? "**/raster-tiles/**" : "**/api/tiles/**", async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (mode === "all" || (mode === "partial" && path === requests[0])) {
      return route.fulfill({ status: 429, headers: { ...headers, "retry-after": "1" } });
    }
    if (mode === "partial") await release.promise;
    if (mode === "recover") await recovery.promise;
    return route.fulfill({ status: 204, headers });
  });

  const status = page.locator("#status.err");
  const retry = page.getByRole("button", { name: "Retry missing tiles" });
  await page.goto(url);
  if (clusters) {
    await page.getByText(/2 features held · 2 pages/).waitFor();
    await page.evaluate(() => { window.testMap.jumpTo({ zoom: 4 }); });
    await status.waitFor();
    await settled(page, source);
    assert.ok(requests.length > 1, "Expected multiple cluster requests");
    assert.match(await status.innerText(), /cluster/i);
    mode = "partial";
    await retry.click();
  }

  // Hold every unrelated 204 until the first tile's 429 has reached the HUD.
  await status.waitFor();
  await retry.waitFor();
  release.resolve();
  await page.waitForFunction(() => window.loadedTiles > 0);
  await settled(page, source);
  assert.ok(await status.isVisible(), `${name}: an unrelated 204 cleared the failure`);

  mode = "recover";
  const before = requests.length;
  const matching = page.waitForRequest(request => new URL(request.url()).pathname === requests[0]);
  await retry.click();
  await matching;
  assert.ok(await status.isVisible(), `${name}: retry cleared the error before recovery`);
  assert.ok(await retry.isDisabled(), `${name}: duplicate retry possible while the request is pending`);
  recovery.resolve();
  await status.waitFor({ state: "hidden" });
  await settled(page, source);
  assert.deepEqual(requests.slice(before), [requests[0]], `${name}: retry only the failed tile`);
  assert.ok(await retry.isHidden());
  if (clusters) await page.getByText(/Server-side clusters/).waitFor();

  // A failed tile at a different zoom must not cover a working view.
  mode = "all";
  await page.evaluate(() => { window.testMap.jumpTo({ zoom: window.testMap.getZoom() - 1 }); });
  await status.waitFor();
  await settled(page, source);
  mode = "ok";
  await page.evaluate(clusters => {
    window.testMap.jumpTo({ zoom: clusters ? 7 : window.testMap.getZoom() - 1 });
  }, clusters);
  if (clusters) await page.getByText(/2 features held · 2 pages/).waitFor();
  else await page.locator("#status").waitFor({ state: "hidden" });
  assert.ok(await retry.isHidden());
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${name} tile failures, retry and camera change passed`);
}

async function checkImageryFallback(failParent) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  page.setDefaultTimeout(10000);
  const url = `${base}/maplibre/imagery.html`;
  await page.route(url, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("map.addControl(", "window.testMap = map; map.addControl(");
    await route.fulfill({ response, body });
  });
  await page.route("**/api/collections/**", route => route.fulfill({ headers, json: { links: [] } }));
  let first;
  let parent;
  let recovering = false;
  const requests = [];
  await page.route("**/raster-tiles/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (!first) {
      first = path;
      parent = path.replace(/(\d+)\/(\d+)\/(\d+)\.png$/, (_, z, x, y) =>
        `${z - 1}/${Math.floor(x / 2)}/${Math.floor(y / 2)}.png`);
    }
    requests.push(path);
    let status = 204;
    if (!recovering && path === first) status = failParent || requests.length > 1 ? 404 : 429;
    if (!recovering && failParent && path === parent) status = 500;
    return route.fulfill({ status, headers });
  });
  const error = page.locator("#status.err");
  const retry = page.getByRole("button", { name: "Retry missing tiles" });
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.testMap));
  await settled(page, "dem");
  if (!failParent) {
    const silent = page.waitForResponse(response =>
      new URL(response.url()).pathname === first && response.status() === 404);
    await retry.click();
    await silent;
    await page.locator("#retry:enabled").waitFor();
    await settled(page, "dem");
  }
  assert.ok(requests.includes(parent), "Expected a lower-zoom fallback after a 404");
  assert.ok(await error.isVisible(), "A fallback cannot clear an unresolved tile failure");
  assert.ok(await retry.isEnabled(), "Allow another retry after a silent 404");
  const before = requests.length;
  recovering = true;
  await retry.click();
  await settled(page, "dem");
  assert.deepEqual(requests.slice(before), [failParent ? parent : first]);
  assert.ok(await error.isHidden());
  await page.close();
}

async function checkCappedCount(estimated) {
  const page = await browser.newPage({ locale: "en-US" });
  const offsets = [];
  await page.route("**/api/collections/**", route => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset"));
    offsets.push(offset);
    const features = Array.from({ length: 1000 }, (_, i) => ({
      id: offset + i, type: "Feature", properties: {},
      geometry: { type: "Point", coordinates: [55, 19] },
    }));
    return route.fulfill({
      headers: estimated ? {
        ...headers,
        "access-control-expose-headers": "X-GeoLens-Number-Matched",
        "x-geolens-number-matched": "estimated",
      } : headers,
      json: {
        type: "FeatureCollection", numberMatched: 20001, numberReturned: features.length, features,
        links: [{ rel: "next", href: `?offset=${offset + features.length}` }],
      },
    });
  });
  await page.goto(`${base}/maplibre/features-viewport.html`);
  const status = await page.locator("#status.capped").innerText({ timeout: 10000 });
  assert.deepEqual(offsets, [0, 1000, 2000, 3000, 4000]);
  assert.ok(status.startsWith(`Holding 5,000 of ${estimated ? "about " : ""}20,001 matched`), status);
  await page.close();
}

try {
  await check("vector-tiles", "subway");
  await check("imagery", "dem");
  await check("features-viewport", "clusters");
  await checkImageryFallback(true);
  await checkImageryFallback(false);
  console.log("Failed DEM fallback and silent 404 retry passed");
  await checkCappedCount(true);
  await checkCappedCount(false);
  console.log("Offset paging and exact and estimated viewport totals passed");
} finally {
  await browser.close();
}
