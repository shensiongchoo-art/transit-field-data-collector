import assert from "node:assert/strict";
import test from "node:test";

import { GeolocationTracker } from "../src/geolocation.js";

test("unsupported GPS yields a non-blocking null snapshot", async () => {
  const tracker = new GeolocationTracker({ geolocation: null });
  await tracker.start();
  assert.deepEqual(tracker.snapshot("2026-07-18T10:00:00.000Z"), {
    timestamp: "2026-07-18T10:00:00.000Z",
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
  assert.deepEqual(fix, { lat: null, long: null, gps_accuracy_m: null, gps_status: "denied" });
});
