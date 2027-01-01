// A real MapLibre load with one failed tile and a second source at the same coordinates.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://localhost:8000";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 640, height: 480 } });
  const target = "/buildings/4/8/7.pbf";
  const sameCoords = "/stations/4/8/7.pbf";
  const sources = ["buildings", "stations"];
  const headers = { "access-control-allow-origin": "*" };
  const style = {
    version: 8, center: [11, 11], zoom: 4,
    sources: Object.fromEntries(sources.map(id => [id, {
      type: "vector", tiles: [`https://tiles.example/${id}/{z}/{x}/{y}.pbf`],
    }])),
    layers: sources.map(id => ({ id, source: id, "source-layer": id, type: "circle" })),
  };
  const footprint = (x, properties) => ({
    type: "Feature", properties,
    geometry: {
      type: "Polygon",
      coordinates: [[[x - 1, 10], [x + 1, 10], [x + 1, 12], [x - 1, 12], [x - 1, 10]]],
    },
  });
  style.sources.blocks = {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: [
        footprint(11, { height_roof: 120.5, construction_year: 1931 }),
        footprint(15, { height_roof: -10, construction_year: 9999 }),
      ],
    },
  };
  style.sources.parks = { type: "geojson", data: footprint(11, {}) };
  style.layers.push(
    { id: "footprints", source: "blocks", type: "fill" },
    { id: "parks", source: "parks", type: "fill" },
    { id: "roofs", source: "blocks", type: "fill-extrusion", minzoom: 13 },
  );
  // Network completion can precede MapLibre's worker result. Observe the
  // real map in the test copy, leaving the published example free of globals.
  const url = `${base}/maplibre/saved-style.html`;
  await page.route(url, async route => {
    const response = await route.fetch();
    const html = await response.text();
    const marker = "map.addControl(";
    assert.ok(html.includes(marker), "Could not attach the MapLibre tile observer");
    const observer = `
      window.__map = map;
      window.loadedTiles = [];
      map.on("sourcedata", ({ sourceId, tile }) => {
        if (tile?.state !== "loaded") return;
        const { z, x, y } = tile.tileID.canonical;
        window.loadedTiles.push("/" + [sourceId, z, x, y].join("/") + ".pbf");
      });
    `;
    await route.fulfill({ response, body: html.replace(marker, observer + marker) });
  });
  const waitForTile = path => page.waitForFunction(
    path => window.loadedTiles.some(tile => tile.startsWith(path)), path, { timeout: 8000 },
  );
  await page.route("**/api/maps/*/style.json", route => route.fulfill({ json: style, headers }));
  let attempts = 0;
  const release = Promise.withResolvers();
  await page.route("https://tiles.example/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === sameCoords) await release.promise;
    const fail = path === target && ++attempts === 1;
    return route.fulfill({ status: fail ? 500 : 204, headers });
  });

  await page.goto(url);
  await page.locator("#status.err").waitFor({ timeout: 10000 });
  release.resolve();
  await waitForTile(sameCoords);
  assert.ok(await page.locator("#status.err").isVisible(), "Another source cleared the error");
  // Zoom far enough out to unload the failed tile. Other tiles can succeed
  // while its error is still relevant.
  await page.locator(".maplibregl-ctrl-zoom-out").click({ clickCount: 3 });
  await waitForTile("/stations/1/");
  assert.equal(attempts, 1);
  assert.ok(await page.locator("#status.err").isVisible(), "Unrelated tile cleared the error");
  await page.locator(".maplibregl-ctrl-zoom-in").click({ clickCount: 3 });
  await waitForTile(target);
  await page.locator("#status:empty:not(.err)").waitFor({ state: "attached", timeout: 8000 });
  assert.ok(attempts >= 2, "Error cleared before retry");
  assert.ok(await page.locator("#links").isVisible(), "Standalone navigation is missing");
  console.log("Saved map tile failure and recovery passed");

  await page.waitForFunction(() => window.__map.loaded() && !window.__map.isMoving(), undefined, { timeout: 8000 });
  const building = page.locator("#building");
  async function inspectAt(longitude) {
    const { x, y } = await page.evaluate(lng => window.__map.project([lng, 11]), longitude);
    await page.mouse.click(x, y);
  }
  await inspectAt(11);
  assert.equal(await building.textContent(), "Roof height 120.5 ft · Built 1931");
  await inspectAt(15);
  assert.equal(await building.textContent(), "Roof height unknown · Year unknown");
  await inspectAt(5);
  assert.match(await building.textContent(), /No building visible/);
  await page.evaluate(() => window.__map.jumpTo({ zoom: 12.5 }));
  await page.waitForFunction(() => window.__map.loaded(), undefined, { timeout: 8000 });
  await inspectAt(11);
  assert.equal(await building.textContent(), "Roof height 120.5 ft · Built 1931");
  await page.evaluate(() => window.__map.jumpTo({ zoom: 13 }));
  await page.waitForFunction(() => window.__map.loaded(), undefined, { timeout: 8000 });
  await page.locator("#map canvas").press("Enter");
  assert.equal(await building.textContent(), "Roof height 120.5 ft · Built 1931");
  assert.equal(await page.locator("#status").textContent(), "");
  await page.locator("#map canvas").press("ArrowRight");
  await page.locator("#building:empty").waitFor({ state: "attached", timeout: 3000 });
  await page.evaluate(() => {
    const map = window.__map;
    map.once("movestart", () => {
      map.getCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    });
    map.jumpTo({ center: [11.01, 11] });
  });
  assert.equal(await building.textContent(), "", "Enter during a pan left stale building details");
  console.log("Saved map building inspection passed");

  const host = "https://host.example/";
  await page.route(host, route => route.fulfill({
    contentType: "text/html",
    body: '<iframe title="Preview" src="' + url + '"></iframe>',
  }));
  const frame = page.frameLocator("iframe");
  async function connectDialog(expected) {
    assert.ok(await frame.locator("#links").isVisible(), "Unrelated frames need navigation");
    await page.evaluate(origin => {
      const frame = document.querySelector("iframe");
      window.addEventListener("message", event => {
        if (event.origin === origin && event.source === frame.contentWindow) window.reply = event.data;
      });
      frame.contentWindow.postMessage("geolens-example:dialog", origin);
    }, new URL(url).origin);
    await frame.locator("#links").waitFor({ state: "hidden", timeout: 5000 });
    await page.waitForFunction(reply => window.reply === reply, expected, { timeout: 10000 });
  }

  await page.route("**/maplibre-gl.mjs", route => route.abort(), { times: 1 });
  await page.goto(host);
  await frame.locator("#status.err").waitFor({ timeout: 5000 });
  assert.match(await frame.locator("#status").textContent(), /MapLibre/);
  assert.ok(await frame.getByRole("link", { name: "Gallery" }).isVisible());
  await connectDialog("geolens-example:unavailable");

  await page.route("**/api/maps/*/style.json", route =>
    route.fulfill({ status: 503, headers }), { times: 1 });
  await page.reload();
  await frame.locator("#status.err").waitFor({ timeout: 5000 });
  assert.match(await frame.locator("#status").textContent(), /saved style/);
  await connectDialog("geolens-example:unavailable");

  await page.reload();
  await connectDialog("geolens-example:ready");
  assert.equal(await frame.locator("#status").textContent(), "");
  console.log("Saved map import failure, unavailable style and recovery passed");
  await frame.getByRole("button", { name: "Zoom in" }).press("Escape", { timeout: 5000 });
  await page.waitForFunction(() => window.reply === "geolens-example:close", undefined, { timeout: 5000 });
  console.log("Escape from a map control reached its enclosing dialog");
} finally {
  await browser.close();
}
