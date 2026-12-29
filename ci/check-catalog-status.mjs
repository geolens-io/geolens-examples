// Exercise catalog states the live demo's populated catalog cannot cover.
// Usage: BASE=http://localhost:8000 node ci/check-catalog-status.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:8000";
const browser = await chromium.launch();
const failures = [];
const record = (id) => ({
  id,
  properties: {
    title: id,
    feature_count: id === "first" ? 1 : 0,
    distributions: [{ type: "vector_tiles", title: "Tiles",
      url: `https://demo.getgeolens.com/api/tiles/data.${id}/{z}/{x}/{y}.pbf` }],
  },
});

try {
  for (const path of ["typescript/catalog-map.html", "search/catalog.html", "stac/browse.html"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.goto(`${BASE}/${path}`);
      const layout = await page.evaluate(() => ({
        map: document.querySelector("#map").getBoundingClientRect().toJSON(),
        scrollWidth: document.documentElement.scrollWidth,
      }));
      assert.ok(layout.map.width >= 380, `map is only ${layout.map.width}px wide`);
      assert.ok(layout.map.height >= 400, `map is only ${layout.map.height}px tall`);
      assert.ok(layout.map.bottom <= 845, "map extends below the viewport");
      assert.ok(layout.scrollWidth <= 390, "page scrolls horizontally");
      console.log(`${path}: mobile map ${layout.map.width}x${layout.map.height}`);
    } catch (error) {
      failures.push(`${path}: ${error.message}`);
    } finally {
      await page.close();
    }
  }

  const search = await browser.newPage();
  try {
    await search.route("**/api/collections/datasets/items?*", (route) => {
      // Only the submitted query should produce the card we wait for.
      const query = new URL(route.request().url()).searchParams.get("q");
      if (query !== "subways") return route.fulfill({ json: { features: [], numberMatched: 0 } });
      return route.fulfill({
        json: { features: [{ id: "one", properties: { title: "Subway" } }], numberMatched: 200 },
      });
    });
    await search.goto(`${BASE}/search/catalog.html`);
    await search.locator("#status").filter({ hasText: /^0 shown$/ }).waitFor({ timeout: 10000 });
    await search.locator("#q").fill("subways");
    await search.locator("#q").press("Enter");
    await search.getByText(/No literal overlap in title, description or keywords/).waitFor({ timeout: 10000 });
    assert.match(await search.locator("#status").innerText(), /200.*approximate/);
    console.log("search overlap and totals: OK");
  } catch (error) {
    failures.push(`search: ${error.message}`);
  } finally {
    await search.close();
  }

  for (const state of ["loading", "empty", "http-error", "network-error", "partial", "endpoints", "selection-error"]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    let release;
    const hold = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/collections/datasets/items") {
        if (state === "loading") await hold;
        if (state === "network-error") return route.abort();
        if (state === "http-error") return route.fulfill({ status: 503, json: { detail: "Unavailable" } });
        const features = ["partial", "endpoints", "selection-error"].includes(state) ? [record("first"), record("second")] : [];
        if (state === "endpoints") {
          features[0].properties.distributions.push(
            { title: "CSV", url: "https://demo.getgeolens.com/api/export?format=csv" },
            { title: "Download", url: "export?format=json" },
          );
        }
        return route.fulfill({ json: { type: "FeatureCollection", features,
          links: state === "partial" ? [{ rel: "next", href: "?offset=2" }] : [] } });
      }
      if (url.pathname.endsWith("/queryables")) {
        return route.fulfill({ json: { properties: { vei: { type: "integer" }, damage: { type: "number" } } } });
      }
      if (url.pathname === "/api/collections/first/items") {
        return route.fulfill({ json: { features: [{ properties: { vei: null, damage: null } }] } });
      }
      if (url.pathname.startsWith("/api/tiles/")) return route.fulfill({ status: 204 });
      if (url.pathname === "/api/collections/second" && state === "selection-error") {
        return route.fulfill({ status: 503, json: { detail: "Unavailable" } });
      }
      if (state === "endpoints") {
        const links = [{ rel: "root", href: "/api/" }];
        if (url.pathname === "/api/collections/first") {
          links.push(
            { rel: "enclosure", title: "Download", href: "/api/export?format=csv" },
            { rel: "tiles", href: record("first").properties.distributions[0].url },
            { rel: "related", title: "Archive", href: "file:///archive" },
            { rel: "related", title: "Script", href: "javascript:void(0)" },
          );
        }
        return route.fulfill({ json: { links } });
      }
      return route.fulfill({ json: { features: [], links: [] } });
    });
    try {
      await page.goto(`${BASE}/typescript/catalog-map.html`);
      const status = page.locator("#catalog-status");
      const picker = page.getByRole("combobox", { name: "Dataset" });
      if (state === "loading") {
        assert.match(await status.innerText(), /Loading catalog/);
        assert.ok(await picker.isDisabled());
        release();
      } else if (state === "empty") {
        await page.waitForFunction(() => document.querySelector("#catalog-status")?.textContent.includes("No vector datasets"));
        assert.ok(await picker.isDisabled());
      } else if (state.endsWith("error") && state !== "selection-error") {
        await page.waitForFunction(() => document.querySelector("#catalog-status")?.textContent.includes("Catalog failed"));
        assert.ok(await picker.isDisabled());
        if (state === "http-error") assert.match(await status.innerText(), /503/);
      } else {
        await page.waitForFunction(() => document.body.dataset.dataset === "first");
        if (state === "endpoints") {
          const links = page.locator("#meta a");
          const destinations = () => links.evaluateAll((anchors) => anchors.map((a) => [a.textContent, a.href]));
          const root = ["root", "https://demo.getgeolens.com/api/"];
          assert.deepEqual(await destinations(), [
            root,
            ["Download", "https://demo.getgeolens.com/api/export?format=csv"],
            ["Download", "https://demo.getgeolens.com/api/export?format=json"],
          ]);
          assert.deepEqual(await page.locator("#meta code").allTextContents(),
            Array(2).fill(record("first").properties.distributions[0].url));
          for (const label of ["Archive", "Script"]) {
            assert.equal(await page.locator("#meta li").getByText(label, { exact: true }).count(), 1);
          }
          await picker.selectOption("second");
          await page.waitForFunction(() => document.body.dataset.dataset === "second");
          assert.deepEqual(await destinations(), [root], "second dataset has no exports");
        } else if (state === "partial") {
          assert.match(await status.innerText(), /first 2 datasets; more/);
          assert.match(await page.locator("#fields").innerText(), /vei: integer\ndamage: number/);
          assert.equal(await page.locator("#meta a").count(), 0, "templates must not be clickable");
          assert.match(await page.locator("#meta code").innerText(), /\{z\}\/\{x\}\/\{y\}/);
          await picker.selectOption("second");
          await page.waitForFunction(() => document.body.dataset.dataset === "second");
          assert.match(await page.locator("#fields").innerText(), /vei: integer/, "schema of empty dataset");
        } else {
          await picker.selectOption("second");
          await page.waitForFunction(() => document.querySelector("#tiles").textContent.includes("Dataset failed"));
          assert.match(await page.locator("#tiles").innerText(), /503/);
          assert.equal(await page.getAttribute("body", "data-dataset"), null);
          await picker.selectOption("first");
          await page.waitForFunction(() => document.body.dataset.dataset === "first");
          assert.equal(await page.locator("#tiles").innerText(), "");
        }
      }
      assert.deepEqual(pageErrors, []);
      console.log(`catalog ${state}: OK`);
    } catch (error) {
      failures.push(`catalog ${state}: ${error.message}`);
    } finally {
      release();
      await page.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
