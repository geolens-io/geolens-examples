// Keep the first task usable before the gallery builds its cards. The live
// sweep checks the map's data and pixels. Here we take the keyboard path.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://localhost:8000";
const browser = await chromium.launch();
const viewport = { width: 320, height: 568 };

try {
  const plain = await browser.newPage({ javaScriptEnabled: false, viewport });
  await plain.goto(`${base}/`);
  const links = plain.locator(".hero a");
  assert.deepEqual(await links.evaluateAll(anchors => anchors.slice(0, 3).map(a => a.getAttribute("href"))), [
    "maplibre/features.html",
    "https://github.com/geolens-io/geolens-examples/blob/main/maplibre/features.html",
    "https://docs.getgeolens.com/guides/quickstart/install/",
  ]);
  await plain.close();

  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(15000);
  await page.goto(`${base}/`);
  const roles = await page.locator('nav a[href^="#"]').evaluateAll(anchors =>
    anchors.map(a => document.getElementById(a.hash.slice(1))?.id));
  for (const role of ["web-developer", "gis-analyst", "data-engineer", "ai-developer", "data-scientist"]) {
    assert.ok(roles.includes(role), `Missing section link for ${role}`);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.route("**/maplibre-gl.mjs", route => route.abort(), { times: 1 });
  await page.getByRole("link", { name: "Open subway map" }).click();
  const picker = page.getByRole("combobox");
  const status = page.locator("#status.err");
  await status.waitFor();
  assert.match(await status.innerText(), /MapLibre.*reload/i);
  assert.ok(await picker.isDisabled());
  assert.equal(await picker.innerText(), "Stations unavailable");
  for (const name of ["stations", "gallery", "source"]) {
    assert.ok(await page.getByRole("link", { name, exact: true }).isVisible());
  }

  const stations = await page.getByRole("link", { name: "stations", exact: true }).getAttribute("href");
  const stationId = stations.split("/").pop();
  await page.route(`**/api/collections/${stationId}/items?*`, route => route.abort(), { times: 1 });
  await page.reload();
  await status.waitFor();
  assert.match(await status.innerText(), /Could not load features/);
  assert.ok(await picker.isDisabled());
  assert.equal(await picker.innerText(), "Stations unavailable");

  await page.reload();
  await page.locator("#station-picker:enabled").waitFor();
  await page.locator("#status").waitFor({ state: "hidden" });
  assert.ok((await picker.boundingBox()).height >= 36, "Station selector is too short for touch");
  await picker.focus();
  await page.keyboard.press("1");
  const popup = page.locator(".maplibregl-popup");
  await popup.getByRole("heading", { name: "1 Av", exact: true }).waitFor();
  assert.match(await popup.innerText(), /Daytime routes: L/);
  const details = popup.locator("pre");
  assert.equal(JSON.parse(await details.innerText()).stop_name, "1 Av");
  await details.focus();
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "detached" });
  assert.ok(await picker.evaluate(select => select === document.activeElement), "Return focus to the picker");
  await picker.selectOption({ label: "2 Av (F)" });
  await popup.waitFor();
  assert.equal(await popup.count(), 1);
  assert.equal(await popup.getByRole("heading").innerText(), "2 Av");
  console.log("Gallery links and keyboard station inspection passed");

  // At a narrow aspect ratio the attribution toggle can cover the fullscreen
  // control. A touch context gets the viewer's larger map buttons.
  const phone = await browser.newPage({ viewport, hasTouch: true });
  await phone.goto(`${base}/embed/iframe.html`, { waitUntil: "domcontentloaded" });
  const fullscreen = phone.frameLocator("#frame").locator(".maplibregl-ctrl-fullscreen");
  await fullscreen.waitFor({ timeout: 20000 });
  assert.ok(await fullscreen.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.bottom <= innerHeight && r.right <= innerWidth &&
      el.contains(document.elementFromPoint(r.right - 5, r.top + r.height / 2));
  }), "The embedded map's fullscreen button is clipped or covered");
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log("Mobile embed controls fit the frame");

  for (const [path, attribution] of [
    ["maplibre/vector-tiles.html", ".maplibregl-ctrl-attrib"],
    ["leaflet/imagery.html", ".leaflet-control-attribution"],
    ["openlayers/imagery.html", ".ol-attribution"],
  ]) {
    await phone.goto(`${base}/${path}`, { waitUntil: "domcontentloaded" });
    await phone.locator(attribution).waitFor({ timeout: 15000 });
    const panel = await phone.locator("#hud").boundingBox();
    const credit = await phone.locator(attribution).boundingBox();
    assert.ok(panel.y + panel.height <= credit.y || panel.x + panel.width <= credit.x,
      `${path}: the information panel covers the map attribution`);
  }
  console.log("Mobile map attributions are clear of the information panel");
} finally {
  await browser.close();
}
