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
  directionForDestination,
  expectedStations,
  findRoute,
  haversineDistance,
  loadRailReference,
  loadStationDataset,
  loadStations,
  nearestStation,
  normalizeStation,
  normalizeStations,
  searchStations,
  stationsForRoute,
  stationsFromRailReference,
} = referenceData;

const railReferenceDocument = JSON.parse(
  await readFile(new URL("../rail-reference.json", import.meta.url), "utf8"),
);

async function loadBundledRailReference() {
  return loadRailReference("/rail-reference.json", {
    fetchImpl: async () => ({
      ok: true,
      json: async () => structuredClone(railReferenceDocument),
    }),
  });
}

test("canonicalizes known field-log aliases but retains unknown typed truth", () => {
  assert.equal(canonicalizeStationName(" TTDI "), "TTDI (Taman Tun Dr Ismail)");
  assert.equal(canonicalizeStationName("Taman Tun Dr. Ismail"), "TTDI (Taman Tun Dr Ismail)");
  assert.equal(canonicalizeStationName("KL Sentral - Redone"), "KL Sentral");
  assert.equal(canonicalizeStationName("Seksyen 7"), "Seksyen 7 Shah Alam");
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

test("loadRailReference preserves metadata and normalizes ordered station entries", async () => {
  let requestedUrl;
  const reference = await loadRailReference("/rail-reference.json", {
    fetchImpl: async (url) => {
      requestedUrl = url;
      return { ok: true, json: async () => structuredClone(railReferenceDocument) };
    },
  });

  assert.equal(requestedUrl, "/rail-reference.json");
  assert.equal(reference.meta.version, "2026-07-19");
  assert.equal(reference.operators.length, 3);
  const kajang = findRoute(reference, "rapid-kl-kg");
  assert.equal(kajang.directions[0].stations[0].canonicalName, "Kwasa Damansara");
  assert.equal(kajang.directions[0].stations[0].code, "KG04");
  assert.deepEqual(kajang.directions[0].stations[0].codes, { KG: "KG04" });
  assert.deepEqual(kajang.directions[0].stations[0].lines, ["KG"]);
  assert.equal(kajang.directions[0].stations[0].source_route_id, "rapid-kl-kg");
  assert.equal(
    findRoute(reference, "rapid-kl-kj").directions[0].stations
      .find((station) => station.id === "KJ15").canonicalName,
    "KL Sentral",
  );
  assert.equal(
    findRoute(reference, "rapid-kl-sa").directions[0].stations
      .find((station) => station.id === "SA15").canonicalName,
    "Seksyen 7 Shah Alam",
  );

  await assert.rejects(
    loadRailReference("/missing.json", {
      fetchImpl: async () => ({ ok: false, status: 503 }),
    }),
    /Unable to load rail reference data \(503\)/,
  );
  await assert.rejects(
    loadRailReference("/invalid.json", {
      fetchImpl: async () => ({ ok: true, json: async () => ({ routes: [] }) }),
    }),
    /must contain operators and routes/,
  );
});

test("bundled rail routes retain audited coverage and reverse order", async () => {
  const reference = await loadBundledRailReference();
  const expectedRoutes = [
    ["rapid-kl-ag", 18, "Ampang", "Sentul Timur"],
    ["rapid-kl-kj", 37, "Putra Heights", "Gombak"],
    ["rapid-kl-sp", 29, "Putra Heights", "Sentul Timur"],
    ["rapid-kl-kg", 29, "Kwasa Damansara", "Kajang"],
    ["rapid-kl-py", 36, "Kwasa Damansara", "Putrajaya Sentral"],
    ["rapid-kl-sa", 20, "Bandar Utama", "Johan Setia"],
    ["rapid-kl-mr", 11, "KL Sentral", "Titiwangsa"],
    ["ktm-seremban", 27, "Batu Caves", "Pulau Sebang/Tampin"],
    ["ktm-port-klang", 35, "Tanjung Malim", "Pelabuhan Klang"],
    ["erl-klia-ekspres", 3, "KL Sentral", "KLIA T2"],
    ["erl-klia-transit", 6, "KL Sentral", "KLIA T2"],
  ];

  assert.deepEqual(reference.routes.map((route) => route.id), expectedRoutes.map(([id]) => id));
  for (const [routeId, stationCount, firstName, lastName] of expectedRoutes) {
    const route = findRoute(reference, routeId);
    assert.ok(route, `${routeId} should be present`);
    assert.equal(route.directions.length, 2, `${routeId} direction count`);
    const outbound = route.directions[0].stations;
    const inbound = route.directions[1].stations;
    assert.equal(outbound.length, stationCount, `${routeId} outbound station count`);
    assert.equal(inbound.length, stationCount, `${routeId} inbound station count`);
    assert.equal(outbound[0].canonicalName, firstName, `${routeId} first station`);
    assert.equal(outbound.at(-1).canonicalName, lastName, `${routeId} last station`);
    assert.deepEqual(
      inbound.map((station) => station.id),
      outbound.map((station) => station.id).reverse(),
      `${routeId} reverse stop-id order`,
    );
    assert.equal(new Set(outbound.map((station) => station.id)).size, stationCount);
    assert.equal(stationsForRoute(route).length, stationCount);
  }
});

test("official ordered rail coordinates take precedence over partial seed coordinates", async () => {
  const reference = await loadBundledRailReference();
  const merged = stationsFromRailReference(reference, normalizeStations([
    { name: "Chan Sow Lin", codes: { PY: "PY24" }, lines: ["PY"], lat: 3.2, long: 101.8 },
  ]));
  const station = merged.find((item) => item.canonicalName === "Chan Sow Lin");
  const officialCoordinates = reference.routes.flatMap((route) => route.directions[0].stations)
    .filter((item) => item.canonicalName === "Chan Sow Lin")
    .map((item) => item.coordinates);
  assert.ok(officialCoordinates.some((coordinates) =>
    coordinates.lat === station.coordinates.lat && coordinates.long === station.coordinates.long
  ));
  assert.notDeepEqual(station.coordinates, { lat: 3.2, long: 101.8 });
});

test("directionForDestination chooses endpoints and intermediate travel direction", async () => {
  const route = findRoute(await loadBundledRailReference(), "rapid-kl-kj");

  assert.equal(directionForDestination(route, "Gombak").id, "0");
  assert.equal(directionForDestination(route, "Putra Heights").id, "1");
  assert.equal(directionForDestination(route, "KLCC", "Bangsar - Bank Rakyat").id, "0");
  assert.equal(directionForDestination(route, "KLCC", "Ampang Park").id, "1");
  assert.equal(directionForDestination(route, "Unknown destination").id, "0");
  assert.equal(directionForDestination(null, "Gombak"), null);

  const erl = findRoute(await loadBundledRailReference(), "erl-klia-transit");
  assert.equal(directionForDestination(erl, "KLIA2", "KL Sentral").id, "0");
});

test("expectedStations advances in either direction and stops at destination", async () => {
  const route = findRoute(await loadBundledRailReference(), "rapid-kl-kj");

  assert.deepEqual(
    expectedStations(route, {
      startName: "Bangsar - Bank Rakyat",
      destinationName: "KLCC",
      limit: 3,
    }).map((station) => station.canonicalName),
    ["Bangsar - Bank Rakyat", "KL Sentral", "Pasar Seni"],
  );
  assert.deepEqual(
    expectedStations(route, {
      startName: "Bangsar - Bank Rakyat",
      destinationName: "KLCC",
      lastStationName: "Dang Wangi",
      limit: 5,
    }).map((station) => station.canonicalName),
    ["Kampung Baru - CBP Coopbank Pertama", "KLCC"],
  );
  assert.deepEqual(
    expectedStations(route, {
      startName: "Ampang Park",
      destinationName: "Pasar Seni",
      lastStationName: "KLCC",
      limit: 3,
    }).map((station) => station.canonicalName),
    ["Kampung Baru - CBP Coopbank Pertama", "Dang Wangi", "Masjid Jamek"],
  );
  assert.deepEqual(
    expectedStations(route, {
      startName: "Ampang Park",
      destinationName: "KLCC",
      lastStationName: "KLCC",
    }),
    [],
  );
  assert.deepEqual(
    expectedStations(route, {
      startName: "Bangsar - Bank Rakyat",
      destinationName: "KLCC",
      lastStationName: "Unrecognized field note",
      limit: 1,
    }).map((station) => station.canonicalName),
    ["Bangsar - Bank Rakyat"],
  );
  assert.deepEqual(expectedStations(route, { limit: 0 }), []);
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
