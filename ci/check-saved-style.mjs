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
  // Network completion can precede MapLibre's worker result. Observe the
  // real map in the test copy, leaving the published example free of globals.
  const url = `${base}/maplibre/saved-style.html`;
  await page.route(url, async route => {
    const response = await route.fetch();
    const html = await response.text();
    const marker = "map.addControl(";
    assert.ok(html.includes(marker), "Could not attach the MapLibre tile observer");
    const observer = `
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
  console.log("Saved map tile failure and recovery passed");
} finally {
  await browser.close();
}
