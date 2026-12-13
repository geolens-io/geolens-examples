// The live demo never sends an oversized 206. Use a finite stream so a
// regression reports a failed assertion instead of exhausting the runner.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://localhost:8000";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    const asset = "/test.copc.laz";
    window.rangeProbe = { chunks: 0, cancelled: false };
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
      if (url.pathname === "/api/collections/datasets/items") {
        return Response.json({ features: [{
          id: "test", properties: { title: url.searchParams.get("q") },
          assets: { pointcloud: { href: asset } },
        }] });
      }
      if (url.pathname !== asset) return fetch(input, options);

      const range = new Headers(options.headers).get("Range");
      const [, start, last] = /^bytes=(\d+)-(\d+)$/.exec(range);
      const size = Number(last) - Number(start) + 1;
      const body = new ReadableStream({
        pull(controller) {
          const n = ++window.rangeProbe.chunks;
          controller.enqueue(new Uint8Array(n === 1 ? size : 1));
          if (n === 8) controller.close();
        },
        cancel() { window.rangeProbe.cancelled = true; },
      }, { highWaterMark: 0 });
      return new Response(body, { status: 206 });
    };
  });
  await page.goto(`${base}/copc/autzen.html`);
  await page.getByText(/COPC failed: Wrong COPC range length/).waitFor({ timeout: 15000 });
  const probe = await page.evaluate(() => window.rangeProbe);
  assert.deepEqual(probe, { chunks: 2, cancelled: true });
  console.log("COPC reader cancelled a headerless response at the first excess byte");
} finally {
  await browser.close();
}
