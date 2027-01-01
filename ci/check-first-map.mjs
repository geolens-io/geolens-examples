// Keep the first task usable before the gallery builds its cards. The live
// sweep checks the map's data and pixels. Here we take the keyboard path.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://localhost:8000";
const lesson = "https://docs.getgeolens.com/guides/quickstart/first-map/";
const browser = await chromium.launch();
const viewport = { width: 320, height: 568 };

async function assertUncovered(target, name) {
  assert.ok(await target.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth &&
      el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), `${name} is clipped or covered`);
}

try {
  const plain = await browser.newPage({ javaScriptEnabled: false, viewport });
  await plain.goto(`${base}/`);
  const links = plain.locator(".hero a");
  assert.deepEqual(await links.evaluateAll(anchors => anchors.slice(0, 4).map(a => a.getAttribute("href"))), [
    "maplibre/features.html",
    "https://github.com/geolens-io/geolens-examples/blob/main/maplibre/features.html",
    lesson,
    "https://docs.getgeolens.com/guides/quickstart/install/",
  ]);
  await plain.setViewportSize({ width: 568, height: 288 });
  await plain.goto(`${base}/maplibre/features.html`);
  const plainTutorial = plain.getByRole("link", { name: "Share your own layer" });
  assert.equal(await plainTutorial.getAttribute("href"), lesson);
  await assertUncovered(plainTutorial, "Share link without JavaScript");
  assert.ok(await plain.getByText(/Enable JavaScript/).isVisible());
  assert.equal(await plain.locator("#status, #station-picker").evaluateAll(els =>
    els.some(el => el.getClientRects().length > 0)), false);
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

  await page.route("**/maplibre/features.html", async route => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "Content-Security-Policy": "worker-src 'none'" },
    });
  }, { times: 1 });
  await page.reload();
  await status.waitFor();
  assert.match(await status.innerText(), /Could not load the map.*reload/i);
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
  await page.keyboard.press("Tab");
  const tutorial = page.getByRole("link", { name: "Share your own layer" });
  assert.ok(await tutorial.evaluate(link => link === document.activeElement));
  assert.ok((await tutorial.boundingBox()).height >= 36, "Share link is too short for touch");
  assert.equal(await tutorial.getAttribute("href"), lesson);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await picker.selectOption({ label: "2 Av (F)" });
  await popup.waitFor();
  assert.equal(await popup.count(), 1);
  assert.equal(await popup.getByRole("heading").innerText(), "2 Av");
  console.log("Gallery links and keyboard station inspection passed");

  const phone = await browser.newPage({ viewport: { width: 568, height: 320 }, hasTouch: true });
  await phone.goto(`${base}/maplibre/features.html`);
  await phone.locator("#station-picker:enabled").waitFor();
  await phone.locator("#status").waitFor({ state: "hidden" });
  const landscapePicker = phone.getByRole("combobox");
  await landscapePicker.focus();
  await phone.keyboard.press("1");
  const station = phone.locator(".maplibregl-popup");
  const focused = station.locator("pre:focus");
  const close = station.getByRole("button");
  await focused.waitFor();
  await assertUncovered(station.getByRole("heading", { name: "1 Av", exact: true }), "Station name");
  await assertUncovered(station.getByText("Daytime routes: L", { exact: true }), "Daytime routes");
  await landscapePicker.focus();
  await assertUncovered(phone.locator("#station-picker:focus"), "Station picker");
  await phone.keyboard.press("Tab");
  await assertUncovered(phone.locator("a:focus", { hasText: "Share your own layer" }), "Share link");
  await assertUncovered(close, "Popup close button");
  await close.tap();
  await station.waitFor({ state: "detached" });

  for (const [width, height, name, routes] of [
    [320, 320, "Franklin Av-Medgar Evers College", "2 3 4 5"],
    [568, 288, "Sutphin Blvd-Archer Av-JFK Airport", "E J Z"],
  ]) {
    await phone.setViewportSize({ width, height });
    await landscapePicker.selectOption({ label: `${name} (${routes})` });
    await focused.waitFor();
    await phone.keyboard.press("PageDown");
    await phone.waitForFunction(() => document.querySelector(".maplibregl-popup pre:focus")?.scrollTop > 0);
    await assertUncovered(focused, "Focused station details");
    await assertUncovered(station.getByRole("heading", { name, exact: true }), "Station name");
    await assertUncovered(station.getByText(`Daytime routes: ${routes}`, { exact: true }), "Daytime routes");
    await assertUncovered(close, "Popup close button");
    await phone.keyboard.press("Escape");
    await station.waitFor({ state: "detached" });
    await assertUncovered(phone.locator("#station-picker:focus"), "Station picker");
  }
  console.log("Station details and controls fit short screens");

  // At a narrow aspect ratio the attribution toggle can cover the fullscreen
  // control. A touch context gets the viewer's larger map buttons.
  await phone.setViewportSize(viewport);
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
