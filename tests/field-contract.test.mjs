import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const [html, appSource, reference] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.js", root), "utf8"),
  readFile(new URL("rail-reference.json", root), "utf8").then(JSON.parse),
]);

test("field session UI uses route/station context and has no generic weather field", () => {
  assert.match(html, /Starting at station/);
  assert.match(html, /Travelling towards station/);
  assert.match(html, /Starting capture position/);
  assert.match(html, /id="route-start-picker"/);
  assert.match(html, /id="station-name-evidence"/);
  assert.match(html, /id="edit-identity-evidence"/);
  assert.match(html, /data-route-context="on_train"/);
  assert.match(html, /data-route-context="platform"/);
  assert.match(html, /capture="environment"/);
  assert.doesNotMatch(html, /session-weather|Weather note/i);
});

test("reference includes all in-scope rail and excludes bus and BRT", () => {
  const routeIds = reference.routes.map((route) => route.id);
  assert.equal(routeIds.length, 11);
  assert.ok(routeIds.includes("rapid-kl-mr"));
  assert.ok(routeIds.includes("erl-klia-ekspres"));
  assert.ok(routeIds.includes("erl-klia-transit"));
  assert.ok(routeIds.includes("ktm-seremban"));
  assert.ok(routeIds.includes("ktm-port-klang"));
  assert.ok(reference.routes.every((route) => route.source_route_id !== "BRT"));
  assert.ok(reference.routes.every((route) => !/bus/i.test(route.name)));
});

test("capture source retains uncertainty, frequency context, and path samples", () => {
  assert.match(appSource, /gps_samples/);
  assert.match(appSource, /gps_reference_only/);
  assert.match(appSource, /service_observation_period/);
  assert.match(appSource, /train_arrivals/);
  assert.match(appSource, /timezone/);
  assert.match(appSource, /walk_samples/);
  assert.match(appSource, /from_location/);
  assert.match(appSource, /path_description/);
  assert.match(appSource, /identity_source/);
  assert.match(appSource, /identity_evidence_level/);
  assert.match(appSource, /resumePendingPhotoAnalysis/);
  assert.match(appSource, /parentRecordId/);
});

test("rail reference records reproducible input provenance", () => {
  assert.equal(reference.meta.generator.version, "1.1.0");
  assert.match(reference.meta.generator.sha256, /^[a-f0-9]{64}$/);
  assert.ok(reference.meta.sources.slice(0, 2).every((source) => /^[a-f0-9]{64}$/.test(source.sha256)));
  assert.match(reference.meta.planner_catalog.sha256, /^[a-f0-9]{64}$/);
  assert.match(reference.meta.regeneration_command, /build-rail-reference\.py/);
});
