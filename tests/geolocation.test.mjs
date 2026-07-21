import assert from "node:assert/strict";
import test from "node:test";

import { GeolocationTracker, LOCATION_PROVENANCE, locationAccuracyBand } from "../src/geolocation.js";

test("location accuracy bands keep wide coordinates reference-only", () => {
  assert.equal(locationAccuracyBand(null), "unknown");
  assert.equal(locationAccuracyBand(50), "narrow");
  assert.equal(locationAccuracyBand(51), "wide");
  assert.equal(locationAccuracyBand(200), "wide");
  assert.equal(locationAccuracyBand(201), "very-wide");
});

test("unsupported GPS yields a non-blocking null snapshot", async () => {
  const tracker = new GeolocationTracker({ geolocation: null });
  await tracker.start();
  assert.deepEqual(tracker.snapshot("2026-07-18T10:00:00.000Z"), {
    timestamp: "2026-07-18T10:00:00.000Z",
    ...LOCATION_PROVENANCE,
    lat: null,
    long: null,
    gps_accuracy_m: null,
    gps_status: "unsupported",
  });
});

test("watch fixes are captured synchronously without waiting for a name prompt", async () => {
  let success;
  const geolocation = {
    watchPosition(onSuccess) { success = onSuccess; return 7; },
    clearWatch() {},
    getCurrentPosition(onSuccess) { onSuccess({ coords: { latitude: 3.1, longitude: 101.6, accuracy: 8 }, timestamp: Date.now() }); },
  };
  const tracker = new GeolocationTracker({ geolocation });
  await tracker.start();
  success({ coords: { latitude: 3.2, longitude: 101.7, accuracy: 12 }, timestamp: Date.now() });
  const capturedAt = "2026-07-18T10:00:00.123Z";
  assert.deepEqual(tracker.snapshot(capturedAt), {
    timestamp: capturedAt,
    ...LOCATION_PROVENANCE,
    lat: 3.2,
    long: 101.7,
    gps_accuracy_m: 12,
    gps_status: "ok",
  });
});

test("fresh fix errors resolve with status instead of rejecting", async () => {
  const geolocation = {
    watchPosition() { return 1; }, clearWatch() {},
    getCurrentPosition(_success, failure) { failure({ code: 1 }); },
  };
  const tracker = new GeolocationTracker({ geolocation });
  const fix = await tracker.requestFreshFix();
  assert.deepEqual(fix, {
    ...LOCATION_PROVENANCE,
    lat: null,
    long: null,
    gps_accuracy_m: null,
    gps_status: "denied",
  });
});

test("watch and fresh fixes request high accuracy without claiming a provider", async () => {
  let watchOptions;
  let freshOptions;
  const geolocation = {
    watchPosition(_success, _failure, options) { watchOptions = options; return 4; },
    clearWatch() {},
    getCurrentPosition(success, _failure, options) {
      freshOptions = options;
      success({ coords: { latitude: 3.14, longitude: 101.69, accuracy: 18 }, timestamp: Date.now() });
    },
  };
  const tracker = new GeolocationTracker({ geolocation });
  await tracker.start();
  const fix = await tracker.requestFreshFix();
  assert.equal(watchOptions.enableHighAccuracy, true);
  assert.equal(freshOptions.enableHighAccuracy, true);
  assert.equal(freshOptions.maximumAge, 0);
  assert.equal(fix.location_provider, "not_exposed");
  assert.equal(fix.high_accuracy_requested, true);
});
