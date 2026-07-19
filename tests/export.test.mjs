import assert from "node:assert/strict";
import test from "node:test";

import {
  buildExportPayload,
  createExportFiles,
  deriveRouteMetrics,
  recordsToCSV,
  restoreExportPayload,
  summarizeQuality,
} from "../src/export.js";

const point = (id, eventType, seconds, extras = {}) => ({
  id,
  session_id: "s1",
  timestamp: new Date(Date.UTC(2026, 6, 18, 10, 0, seconds)).toISOString(),
  event_type: eventType,
  gps_status: "ok",
  lat: 3.1,
  long: 101.6,
  is_deleted: false,
  ...extras,
});

test("derives hops while excluding pause and transfer intervals", () => {
  const metrics = deriveRouteMetrics([
    point("a", "station_arrival", 0, { station_name: "A" }),
    point("p", "pause", 10),
    point("r", "resume", 20),
    point("t1", "transfer_walk_start", 30),
    point("t2", "transfer_walk_end", 40),
    point("b", "station_arrival", 60, { station_name: "B" }),
  ]);

  assert.equal(metrics.hops.length, 1);
  assert.equal(metrics.hops[0].hop_seconds, 40);
  assert.equal(metrics.hops[0].excluded_seconds, 20);
  assert.equal(metrics.transfer_walks[0].seconds, 10);
  assert.equal(metrics.pauses[0].seconds, 10);
});

test("does not derive cross-route hops and excludes an unclosed pause", () => {
  const mixed = deriveRouteMetrics([
    point("a", "station_arrival", 0, { route_id: "route-a" }),
    point("b", "station_arrival", 20, { route_id: "route-b" }),
  ]);
  assert.equal(mixed.hops.length, 0);

  const interrupted = deriveRouteMetrics([
    point("start", "station_arrival", 0, { route_id: "route-a" }),
    point("pause", "pause", 10, { route_id: "route-a" }),
    point("end", "station_arrival", 60, { route_id: "route-a" }),
  ]);
  assert.equal(interrupted.hops[0].hop_seconds, 10);
  assert.equal(interrupted.hops[0].excluded_seconds, 50);
});

test("pairs dwell events and groups consecutive GPS dropouts", () => {
  const metrics = deriveRouteMetrics([
    point("open", "doors_open", 1, { gps_status: "denied" }),
    point("closed", "doors_closed", 9, { gps_status: "timeout" }),
    point("ok", "station_arrival", 12),
    point("stale", "station_arrival", 20, { gps_status: "stale" }),
  ]);
  assert.equal(metrics.dwells[0].seconds, 8);
  assert.deepEqual(metrics.gps_dropout_zones.map((zone) => zone.point_count), [2, 1]);
  assert.deepEqual(metrics.gps_dropout_zones[0].statuses, ["denied", "timeout"]);
});

test("does not pair dwell events across route or station context", () => {
  const metrics = deriveRouteMetrics([
    point("open-a", "doors_open", 1, {
      route_id: "route-a", destination_station: "End A", station_name: "Station A",
    }),
    point("closed-b", "doors_closed", 9, {
      route_id: "route-b", destination_station: "End B", station_name: "Station B",
    }),
  ]);
  assert.equal(metrics.dwells.length, 0);
});

test("ignores deleted records and malformed or reversed event pairs", () => {
  const metrics = deriveRouteMetrics([
    point("deleted", "station_arrival", 0, { is_deleted: true }),
    point("close-first", "doors_closed", 3),
    point("arrival", "station_arrival", 5),
    point("open-late", "doors_open", 8),
  ]);
  assert.equal(metrics.hops.length, 0);
  assert.equal(metrics.dwells.length, 0);
});

test("quality summary counts capture rows, GPS coordinates, and anomalies", () => {
  const data = {
    route_points: [
      point("a", "station_arrival", 0),
      point("x", "anomaly", 1, { lat: null, long: null, gps_status: "denied" }),
    ],
    station_surveys: [{ ...point("survey", undefined, 2), station_name: "A" }],
    photos: [],
    bus_route_points: [],
  };
  assert.deepEqual(summarizeQuality(data, "s1"), {
    points_captured: 3,
    gps_samples: 3,
    points_with_gps: 2,
    gps_percent: 66.7,
    gps_reference_only_count: 2,
    gps_status_counts: { ok: 2, denied: 1 },
    anomalies_count: 1,
  });
});

test("quality summary uses separate station GPS samples and flags wide radii", () => {
  const survey = {
    ...point("survey", undefined, 2),
    gps_samples: [
      point("sample-1", undefined, 3, { gps_accuracy_m: 25 }),
      point("sample-2", undefined, 4, { gps_accuracy_m: 350, gps_reference_only: true }),
    ],
  };
  const quality = summarizeQuality({
    route_points: [], station_surveys: [survey], photos: [], bus_route_points: [],
  }, "s1");
  assert.equal(quality.points_captured, 1);
  assert.equal(quality.gps_samples, 2);
  assert.equal(quality.gps_reference_only_count, 1);
});

test("quality summary treats missing accuracy as reference-only GPS", () => {
  const quality = summarizeQuality({
    route_points: [point("unknown-radius", undefined, 2, { gps_accuracy_m: null })],
    station_surveys: [], photos: [], bus_route_points: [],
  }, "s1");
  assert.equal(quality.points_with_gps, 1);
  assert.equal(quality.gps_reference_only_count, 1);
});

test("CSV is RFC4180-shaped and protects formula-leading user text", () => {
  const csv = recordsToCSV([{ id: "1", note: "comma, quote \" and\nline", station_name: "=CMD()" }]);
  assert.match(csv, /^"id","note","station_name"\r\n/);
  assert.match(csv, /"comma, quote "" and\nline"/);
  assert.match(csv, /"'=CMD\(\)"/);
});

test("combined JSON round-trips photo blobs and all stores", async () => {
  const blob = new Blob(["photo bytes"], { type: "image/jpeg" });
  const data = {
    sessions: [{ id: "s1", started_at: "2026-07-18T10:00:00.000Z" }],
    route_points: [point("a", "station_arrival", 0)],
    station_surveys: [],
    photos: [{ ...point("photo", undefined, 1), blob }],
    bus_route_points: [],
  };
  const payload = await buildExportPayload(data, {
    now: new Date("2026-07-18T12:00:00.000Z"),
  });
  const jsonRoundTrip = JSON.parse(JSON.stringify(payload));
  const restored = restoreExportPayload(jsonRoundTrip);

  assert.equal(restored.photos[0].blob.type, "image/jpeg");
  assert.equal(await restored.photos[0].blob.text(), "photo bytes");
  assert.equal(restored.route_points[0].id, "a");
  assert.deepEqual(Object.keys(restored).sort(), [
    "bus_route_points", "photos", "route_points", "sessions", "station_surveys",
  ]);
});

test("file bundle contains five CSV tables and one lossless JSON without photo base64 in CSV", async () => {
  if (typeof globalThis.File === "undefined") {
    globalThis.File = class File extends Blob {
      constructor(parts, name, options) {
        super(parts, options);
        this.name = name;
      }
    };
  }
  const payload = await buildExportPayload({
    sessions: [{ id: "s1", started_at: "2026-07-18T10:00:00Z" }],
    route_points: [], station_surveys: [], bus_route_points: [],
    photos: [{ id: "p1", session_id: "s1", blob: new Blob(["secret binary"], { type: "image/jpeg" }) }],
  });
  const files = createExportFiles(payload);
  assert.equal(files.length, 6);
  assert.equal(files.filter((file) => file.name.endsWith(".csv")).length, 5);
  assert.equal(files.filter((file) => file.name.endsWith(".json")).length, 1);
  const photosCsv = files.find((file) => file.name.includes("-photos-"));
  assert.match(await photosCsv.text(), /included_in_combined_json/);
  assert.doesNotMatch(await photosCsv.text(), /c2VjcmV0IGJpbmFyeQ==/);
  assert.match(await files.find((file) => file.name.endsWith(".json")).text(), /c2VjcmV0IGJpbmFyeQ==/);
});

test("per-session export excludes records from other sessions", async () => {
  const data = {
    sessions: [
      { id: "s1", started_at: "2026-07-18T10:00:00.000Z" },
      { id: "s2", started_at: "2026-07-18T11:00:00.000Z" },
    ],
    route_points: [point("a", "station_arrival", 0), { ...point("b", "station_arrival", 1), session_id: "s2" }],
    station_surveys: [], photos: [], bus_route_points: [],
  };
  const payload = await buildExportPayload(data, { sessionId: "s1" });
  assert.deepEqual(payload.data.sessions.map((session) => session.id), ["s1"]);
  assert.deepEqual(payload.data.route_points.map((record) => record.id), ["a"]);
});
