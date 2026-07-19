import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Import as an ES module even when this isolated test runs before package.json
// has declared the browser application's module type.
const sourceUrl = new URL("../src/reference-data.js", import.meta.url);
const source = await readFile(sourceUrl, "utf8");
const referenceData = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

const {
  canonicalizeStationName,
  haversineDistance,
  loadStationDataset,
  loadStations,
  nearestStation,
  normalizeStation,
  normalizeStations,
  searchStations,
} = referenceData;

test("canonicalizes known field-log aliases but retains unknown typed truth", () => {
  assert.equal(canonicalizeStationName(" TTDI "), "TTDI (Taman Tun Dr Ismail)");
  assert.equal(canonicalizeStationName("Taman Tun Dr. Ismail"), "TTDI (Taman Tun Dr Ismail)");
  assert.equal(canonicalizeStationName("Kepong Sentral KTM"), "Kepong Sentral KTM");
  assert.equal(canonicalizeStationName("KTM Kepong Sentral"), "KTM Kepong Sentral");
  assert.equal(canonicalizeStationName("  New Station  Name "), "New Station Name");
});

test("normalizes a station for autocomplete without mutating its source", () => {
  const sourceStation = {
    name: "TTDI",
    codes: { KG: "KG07", FUTURE: null },
    lines: ["KG"],
    lat: 3.136575,
    long: 101.630944,
    field_verified: true,
  };
  const before = structuredClone(sourceStation);
  const station = normalizeStation(sourceStation);

  assert.deepEqual(sourceStation, before);
  assert.equal(station.name, "TTDI");
  assert.equal(station.originalName, "TTDI");
  assert.equal(station.canonicalName, "TTDI (Taman Tun Dr Ismail)");
  assert.equal(station.label, station.canonicalName);
  assert.equal(station.value, station.canonicalName);
  assert.equal(station.code, "KG07");
  assert.deepEqual(station.codeList, ["KG07"]);
  assert.ok(station.searchText.includes("Taman Tun Dr Ismail"));
  assert.deepEqual(station.coordinates, { lat: 3.136575, long: 101.630944 });
  assert.equal(station.field_verified, true);
  assert.equal(station.source, sourceStation);
  assert.notEqual(station.codes, sourceStation.codes);
  assert.notEqual(station.lines, sourceStation.lines);
});

test("keeps stations with null coordinates available for text search", () => {
  const stations = normalizeStations([
    { name: "Kepong Sentral", codes: { PY: "PY08" }, lines: ["PY"], lat: null, long: null },
    { name: "Kayu Ara", codes: { SA: "SA02" }, lines: ["SA"], lat: 3.135, long: 101.617 },
  ]);

  assert.equal(searchStations(stations, "kepong")[0].canonicalName, "Kepong Sentral");
  assert.equal(stations[0].coordinates, null);
});

test("normalizes every entry in the bundled seed", async () => {
  const seed = JSON.parse(await readFile(new URL("../stations-seed.json", import.meta.url), "utf8"));
  const stations = normalizeStations(seed.stations);

  assert.equal(stations.length, seed.stations.length);
  assert.ok(stations.length >= 50);
  assert.ok(stations.every((station) => station.label && station.value && station.searchText));
  assert.equal(
    searchStations(stations, "TTDI")[0].canonicalName,
    "TTDI (Taman Tun Dr Ismail)",
  );
  assert.equal(
    searchStations(stations, "Kepong Sentral KTM")[0].canonicalName,
    "Kepong Sentral",
  );
});

test("searches names, aliases, and codes with a newest-first recent boost", () => {
  const stations = normalizeStations([
    { name: "TTDI (Taman Tun Dr Ismail)", codes: { KG: "KG07" }, lines: ["KG"] },
    { name: "Kepong Baru", codes: { PY: "PY10" }, lines: ["PY"] },
    { name: "Kepong Sentral", codes: { PY: "PY08" }, lines: ["PY", "KTM"] },
  ]);

  assert.equal(searchStations(stations, "TTDI")[0].canonicalName, "TTDI (Taman Tun Dr Ismail)");
  assert.equal(searchStations(stations, "kg07")[0].canonicalName, "TTDI (Taman Tun Dr Ismail)");
  assert.deepEqual(
    searchStations(stations, "kepong", {
      recentStationNames: ["Kepong Sentral", "Kepong Baru"],
    }).map((station) => station.canonicalName),
    ["Kepong Sentral", "Kepong Baru"],
  );
  assert.deepEqual(
    searchStations(stations, "", { recentStationNames: [{ station_name: "Kepong Baru" }] })
      .map((station) => station.canonicalName),
    ["Kepong Baru", "Kepong Sentral", "TTDI (Taman Tun Dr Ismail)"],
  );
  assert.deepEqual(searchStations(stations, "new typed station"), []);
  assert.deepEqual(searchStations(stations, "", { limit: 0 }), []);
});

test("loads and preserves the seed document metadata through an injected fetch", async () => {
  const payload = {
    meta: { version: "test" },
    lines: [{ code: "KG", name: "Kajang Line" }],
    stations: [{ name: "TTDI", codes: { KG: "KG07" }, lines: ["KG"] }],
  };
  let requestedUrl;
  const fetchImpl = async (url) => {
    requestedUrl = url;
    return { ok: true, json: async () => structuredClone(payload) };
  };

  const dataset = await loadStationDataset("/stations-seed.json", { fetchImpl });
  assert.equal(requestedUrl, "/stations-seed.json");
  assert.deepEqual(dataset.meta, payload.meta);
  assert.deepEqual(dataset.lines, payload.lines);
  assert.equal(dataset.stations[0].canonicalName, "TTDI (Taman Tun Dr Ismail)");

  const stations = await loadStations("/stations-seed.json", { fetchImpl });
  assert.equal(stations.length, 1);
  assert.equal(stations[0].code, "KG07");
});

test("reports useful fetch and payload errors", async () => {
  await assert.rejects(
    loadStations("/missing.json", {
      fetchImpl: async () => ({ ok: false, status: 404 }),
    }),
    /Unable to load station reference data \(404\)/,
  );
  await assert.rejects(
    loadStations("/broken.json", {
      fetchImpl: async () => ({ ok: true, json: async () => ({ stations: null }) }),
    }),
    /Stations must be an array/,
  );
});

test("computes haversine distance in metres", () => {
  assert.equal(haversineDistance(3.1, 101.6, 3.1, 101.6), 0);
  const oneDegreeAtEquator = haversineDistance(0, 0, 0, 1);
  assert.ok(Math.abs(oneDegreeAtEquator - 111_195) < 2);
  assert.throws(() => haversineDistance(null, 0, 0, 1), /finite and in range/);
});

test("finds the nearest station and ignores missing or invalid coordinates", () => {
  const rawStations = [
    { name: "Missing", lat: null, long: null },
    { name: "Invalid", lat: 200, long: 101.6 },
    { name: "Far", lat: 3.2, long: 101.7 },
    { name: "Near", lat: 3.1001, long: 101.6001 },
  ];
  const result = nearestStation(rawStations, 3.1, 101.6);

  assert.equal(result.station.canonicalName, "Near");
  assert.ok(result.distanceMeters > 0 && result.distanceMeters < 20);
  assert.equal(result.distance, result.distanceMeters);
  assert.equal(nearestStation(rawStations.slice(0, 2), 3.1, 101.6), null);
  assert.equal(nearestStation(rawStations, null, 101.6), null);
});
