import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const [html, appSource, styleSource, reference] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.js", root), "utf8"),
  readFile(new URL("styles.css", root), "utf8"),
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

test("route log and every station survey section use compact disclosures", () => {
  assert.match(html, /<details id="route-log-panel" class="route-log-panel">/);
  assert.match(html, /id="route-count"[^>]+role="status"[^>]+aria-live="polite"/);
  for (const key of [
    "confidence", "arrivals", "identity", "platform-status", "interchanges",
    "exits", "facilities", "accessibility", "other",
  ]) {
    assert.match(appSource, new RegExp(`data-ui-key="survey:${key}"`));
  }
  assert.match(appSource, /state\.surveyOpenUiKeys = new Set/);
  assert.match(appSource, /function rememberOpenSurveyUi/);
  assert.match(appSource, /function restoreSurveyButtonFocus/);
  assert.match(appSource, /renderSurveyForm\(\{ preserveOpen: false \}\)/);
  assert.match(appSource, /surveyOpenAttribute\("survey:interchanges"\)/);
  assert.match(appSource, /\$\("#route-log-panel"\)\.open = false/);
});

test("captured data can be previewed without invoking export", () => {
  assert.match(html, /id="preview-tab" role="tab"[^>]+aria-selected="true"[^>]+aria-controls="preview-panel"/);
  assert.match(html, /id="export-tab" role="tab"[^>]+aria-controls="export-panel"/);
  assert.match(html, /id="preview-panel" role="tabpanel"/);
  assert.match(html, /id="preview-session"/);
  assert.match(appSource, /state\.previewData = await readAllData\(\)/);
  assert.match(appSource, /Nothing was exported/);
  assert.match(appSource, /renderPreviewSession/);
  assert.match(appSource, /URL\.revokeObjectURL/);
  assert.match(appSource, /\["ArrowLeft", "ArrowRight", "Home", "End"\]/);
  assert.match(styleSource, /\.data-tabs button\[aria-selected="true"\]/);
});

test("unfinished sessions have an explicit permanent cascade-removal action", () => {
  assert.match(appSource, /data-remove-session-id/);
  assert.match(appSource, /Permanently remove/);
  assert.match(appSource, /observations and photos in it will be deleted/);
  assert.match(appSource, /deleteUnfinishedSession\(sessionId\)/);
  assert.match(styleSource, /\.resume-item \.resume-remove/);
});

test("location UI reports radius and age without claiming a provider", () => {
  assert.match(html, /Location status; open explanation/);
  assert.match(html, /does not reveal whether the fix came from satellites, Wi-Fi, mobile networks, sensors, or a combination/);
  assert.match(html, /High accuracy is requested/);
  assert.match(appSource, /Source: not exposed by browser/);
  assert.match(appSource, /setInterval\(renderLocationIndicator, 5_000\)/);
  assert.match(appSource, /Narrow · \$\{Math\.round\(accuracy\)\} m radius/);
  assert.doesNotMatch(appSource, /`GPS ±/);
});

test("every survey question has tap-accessible purpose and example help", () => {
  const expectedKeys = [
    "observation_context", "evidence_level", "gps_samples", "train_arrivals",
    "service_destination", "service_platform_location", "service_observation_period",
    "identity_evidence_level", "station_name", "station_code", "line_codes",
    "platform_type", "operational_status", "interchanges_checked",
    "interchange_to_route", "interchange_from_location", "interchange_to_location",
    "interchange_transfer_type", "interchange_covered", "interchange_mobility_mode",
    "interchange_walk_condition", "interchange_walk_timer",
    "interchange_path_description", "interchange_notes", "exits_checked", "exit_label",
    "exit_leads_to", "facilities_checked", "facilities", "facility_condition_notes",
    "lift_working", "level_boarding", "platform_gap_note", "feeder_bus_routes",
    "fare_gate_type", "first_last_train_note",
  ];
  const registryStart = appSource.indexOf("const SURVEY_HELP");
  const registryEnd = appSource.indexOf("\n});", registryStart);
  const registry = appSource.slice(registryStart, registryEnd);
  const renderedForm = appSource.slice(appSource.indexOf("function renderSurveyForm"));

  for (const key of expectedKeys) {
    assert.match(
      registry,
      new RegExp(`${key}: \\{[\\s\\S]*?purpose: "[^"]+"[\\s\\S]*?example: "[^"]+"`),
      `missing complete help copy for ${key}`,
    );
    assert.ok(renderedForm.includes(`"${key}"`), `survey does not render help for ${key}`);
  }
  assert.match(appSource, /<details class="field-help"/);
  assert.match(appSource, /aria-label="Help for/);
  assert.match(appSource, /data-close-survey-help/);
  assert.match(appSource, /\.field-help\[open\]", event\.target/);
  assert.match(styleSource, /\.field-help > summary[\s\S]*min-height: 44px/);
});

test("ambiguous survey options keep conservative field meanings", () => {
  assert.match(appSource, /At grade is roughly ground level/);
  assert.match(appSource, /Half-sunken is below ground in an open or partly covered cutting/);
  assert.match(appSource, /Pass-through only means trains traverse without passenger boarding/);
  assert.match(appSource, /Area checked means you deliberately inspected/);
  assert.match(appSource, /entire recorded walking route is protected by a continuous roof/);
  assert.match(appSource, /Inside paid area/);
  assert.match(appSource, /Exit and re-enter/);
  assert.match(appSource, /\[\["null", "Not recorded"\], \["paid"/);
  assert.match(appSource, /button\.setAttribute\("aria-pressed", String\(active\)\)/);
  assert.match(appSource, /Stop the running interchange walk before completing this survey/);
  assert.match(styleSource, /@media \(max-width: 390px\)[\s\S]*\.inline-fields \{ grid-template-columns: 1fr/);
  assert.doesNotMatch(appSource, /if \(field === "facilities"\) state\.survey\.facilities_checked = true/);
  assert.doesNotMatch(appSource, /data-add-interchange"\)\) \{\s*state\.survey\.interchanges_checked = true/);
  assert.doesNotMatch(appSource, /data-add-exit"\)\) \{\s*state\.survey\.exits_checked = true/);
});

test("rail reference records reproducible input provenance", () => {
  assert.equal(reference.meta.generator.version, "1.1.0");
  assert.match(reference.meta.generator.sha256, /^[a-f0-9]{64}$/);
  assert.ok(reference.meta.sources.slice(0, 2).every((source) => /^[a-f0-9]{64}$/.test(source.sha256)));
  assert.match(reference.meta.planner_catalog.sha256, /^[a-f0-9]{64}$/);
  assert.match(reference.meta.regeneration_command, /build-rail-reference\.py/);
});
