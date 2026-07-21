import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("manifest describes an installable standalone app with raster icons", async () => {
  const manifest = JSON.parse(await read("manifest.webmanifest"));
  assert.equal(manifest.name, "Transit Field Data Collector");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  for (const size of ["192x192", "512x512"]) {
    const icon = manifest.icons.find((item) => item.type === "image/png" && item.sizes === size && item.purpose === "any");
    assert.ok(icon, `missing ${size} any-purpose PNG`);
    assert.ok(existsSync(new URL(icon.src, root)), `missing ${icon.src}`);
  }
  assert.ok(manifest.icons.some((item) => item.purpose === "maskable"));
});

test("PNG icon dimensions match their manifest declarations", async () => {
  for (const [path, expected] of [["assets/icon-192.png", 192], ["assets/icon-512.png", 512], ["assets/maskable-512.png", 512]]) {
    const png = await readFile(new URL(path, root));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), expected);
    assert.equal(png.readUInt32BE(20), expected);
  }
});

test("HTML points to the local manifest, module, iOS icon, and disabled bus UI", async () => {
  const html = await read("index.html");
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="\.\/assets\/icon-192\.png"/);
  assert.match(html, /type="module" src="\.\/src\/app\.js"/);
  assert.match(html, /class="mode-button bus-mode" type="button" disabled/);
  assert.doesNotMatch(html, /https?:\/\//);
});

test("service worker's core cache covers every runtime module and reference asset", async () => {
  const worker = await read("service-worker.js");
  assert.match(worker, /CACHE_VERSION = "v4"/);
  for (const path of [
    "./index.html", "./styles.css", "./manifest.webmanifest", "./stations-seed.json",
    "./rail-reference.json",
    "./src/app.js", "./src/db.js", "./src/geolocation.js", "./src/export.js",
    "./src/reference-data.js", "./assets/icon-192.png", "./assets/icon-512.png",
  ]) {
    assert.ok(worker.includes(`"${path}"`), `service worker does not cache ${path}`);
  }
  assert.match(worker, /request\.mode === "navigate"/);
  assert.match(worker, /cache\.match\(appUrl\("\.\/index\.html"\)\)/);
});

test("database contract exposes all prompt-required stores", async () => {
  const { STORE_NAMES } = await import("../src/db.js");
  assert.deepEqual(STORE_NAMES, [
    "sessions", "route_points", "station_surveys", "photos", "bus_route_points",
  ]);
});
