import {
  deleteUnfinishedSession,
  getAllRecords,
  getOpenSessions,
  getRecord,
  getRecordsBySession,
  importRecords,
  openTransitDB,
  putPhotoWithLink,
  putRecord,
  readAllData,
  softDeleteRecord,
  updateRecord,
} from "./db.js";
import { createGeolocationTracker, locationAccuracyBand } from "./geolocation.js";
import {
  buildExportPayload,
  createExportFiles,
  deriveRouteMetrics,
  restoreExportPayload,
  summarizeQuality,
} from "./export.js";
import {
  expectedStations,
  findRoute,
  loadRailReference,
  loadStationDataset,
  nearestStation,
  searchStations,
  stationsForRoute,
  stationsFromRailReference,
} from "./reference-data.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const nowIso = () => new Date().toISOString();
const uuid = () => globalThis.crypto?.randomUUID?.()
  || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const ROUTE_LABELS = Object.freeze({
  station_arrival: "Station arrival",
  doors_open: "Doors open",
  doors_closed: "Doors closed",
  departed: "Departed",
  transfer_walk_start: "Transfer walk started",
  transfer_walk_end: "Transfer walk ended",
  pause: "Paused",
  resume: "Resumed",
  anomaly: "Anomaly",
  note: "Note",
});

const FACILITIES = Object.freeze([
  ["lift", "Lift"], ["escalator", "Escalator"], ["toilet", "Toilet"],
  ["surau", "Surau"], ["parking", "Parking"], ["park_and_ride", "Park & Ride"],
  ["feeder_bus", "Feeder bus"], ["taxi_stand", "Taxi stand"],
  ["bike_parking", "Bike parking"], ["shops", "Shops"], ["atm", "ATM"],
]);
const OBSERVATION_CONTEXT_LABELS = Object.freeze({
  on_train: "On train",
  platform: "Platform",
  concourse: "Concourse",
  entrance_exit: "Entrance / exit",
  outside_station: "Outside station",
  unknown: "Not sure",
});

const SURVEY_HELP = Object.freeze({
  observation_context: {
    title: "Capturing at",
    purpose: "Where you and the device were when this observation was made. It does not describe an estimated station centre.",
    example: "Choose Platform while standing beside the Platform 1 sign.",
  },
  evidence_level: {
    title: "Evidence",
    purpose: "The default evidence basis for checklist answers that do not have their own evidence control. Seen now is direct field observation; Reference only is unverified source material; Not observed means no evidence was collected. Location samples keep their browser-reported radius, but the provider is not exposed.",
    example: "A facility copied from a directory but not visited is Reference only.",
  },
  gps_samples: {
    title: "Location samples",
    purpose: "Saves a separate position reading with its time, capture context and browser-reported 95% accuracy radius. It is not treated as the station centre, and the provider is not exposed.",
    example: "Capture one sample on the platform and another at Exit A.",
  },
  train_arrivals: {
    title: "Train arrived now",
    purpose: "Tap once when each comparable train reaches your observation point. The raw times are retained for service-frequency analysis.",
    example: "Tap as a Kajang-bound train reaches Platform 1; exclude an out-of-service train.",
  },
  service_destination: {
    title: "Train travelling towards",
    purpose: "Choose the destination shown on the train or platform display. Use the same destination for comparable arrival samples.",
    example: "Kajang.",
  },
  service_platform_location: {
    title: "Platform / observation point",
    purpose: "Describes exactly where you waited so another sample can use the same place.",
    example: "Platform 1, marker A.",
  },
  service_observation_period: {
    title: "Current time band",
    purpose: "Peak is your consistently defined rush-hour window; Off-peak is outside it; Late night is near service end. Choose Not sure instead of guessing.",
    example: "Peak for a weekday morning sample collected using the same defined window.",
  },
  identity_evidence_level: {
    title: "How the station identity was obtained",
    purpose: "Name/code seen now means every retained name, code and line value was confirmed on site during this visit. Remove any unverified prefilled value first. Reference label only means the app or another source supplied the identity and you did not fully verify it.",
    example: "A photo of ‘Pasar Seni KJ14/KG16’ is seen now; an unseen prefilled Muzium Negara label is reference only.",
  },
  station_name: {
    title: "Station name",
    purpose: "Keep the suggested spelling when Reference label only is selected, or enter the official spelling you observed and choose Name/code seen now. Free text is allowed when the reference is wrong.",
    example: "Pasar Seni, marked seen now only after confirming the sign.",
  },
  station_code: {
    title: "Station code",
    purpose: "Keep a suggested code as reference-only, or enter it exactly as displayed and mark the identity seen now. Leave it blank when neither a reference nor observation supplies one.",
    example: "KG16, with the identity evidence showing whether it was observed or only suggested.",
  },
  line_codes: {
    title: "Lines",
    purpose: "Retain reference-suggested lines under Reference label only, or select the lines confirmed on station signs and mark the identity seen now. Do not turn a suggestion into a direct observation.",
    example: "KJ and KG at Pasar Seni, with the identity evidence recording how they were obtained.",
  },
  platform_type: {
    title: "Platform type",
    purpose: "Choose Not recorded instead of guessing. Otherwise classify the selected route’s observed platform, not the entire interchange. Elevated is above surrounding ground; At grade is roughly ground level; Underground is fully below ground and enclosed; Half-sunken is below ground in an open or partly covered cutting.",
    example: "A platform below road level with daylight and open sky is Half-sunken.",
  },
  operational_status: {
    title: "Operational status",
    purpose: "Answer for the selected route and observed platform, not every service at the interchange. Operational allows normal boarding. Closed is not serving passengers. Pass-through only means trains traverse without passenger boarding. Unknown means you could not verify the status.",
    example: "Choose Pass-through only when trains cross the station without stopping.",
  },
  interchanges_checked: {
    title: "Interchange area checked",
    purpose: "Not checked means missing entries must not be read as ‘none’. Area checked means you deliberately inspected the relevant signs, concourse and available paths and recorded what you found.",
    example: "Leave Not checked if you saw one connection while rushing to a train but did not inspect the area.",
  },
  interchange_to_route: {
    title: "To route",
    purpose: "Add one interchange entry for each rail route reachable by this physical transfer path.",
    example: "MRT Kajang Line to LRT Kelana Jaya Line.",
  },
  interchange_from_location: {
    title: "From location",
    purpose: "The reproducible physical landmark where this transfer walk starts.",
    example: "KG northbound platform lift door.",
  },
  interchange_to_location: {
    title: "To location",
    purpose: "The reproducible physical landmark where this transfer walk ends.",
    example: "KJ platform marker 3.",
  },
  interchange_transfer_type: {
    title: "Transfer type",
    purpose: "Choose Not recorded if the fare boundary was not verified. Inside paid area means no exit and re-entry through fare gates. Exit and re-enter means the route crosses into a public area and through another gate.",
    example: "A connecting concourse without tapping out is Inside paid area.",
  },
  interchange_covered: {
    title: "Fully sheltered path",
    purpose: "Yes means the entire recorded walking route is protected by a continuous roof or building. No means any meaningful segment is open to the sky. Unknown means it was not verified.",
    example: "A 20-metre uncovered pavement segment makes the answer No.",
  },
  interchange_mobility_mode: {
    title: "Movement used",
    purpose: "Record how you travelled this particular path: level walking, stairs, escalator, lift or a mixture.",
    example: "Choose Mixed for a lift followed by a level corridor.",
  },
  interchange_walk_condition: {
    title: "Conditions",
    purpose: "Normal means no notable delay; Crowded means passenger density materially affected the walk; Wet / slippery describes the path surface; Works / closure means construction or a closed path segment affected this walk; Wayfinding / detour means signs or routing changed the path. This is not the station’s operational status.",
    example: "Choose Wayfinding / detour when temporary signs route you around construction.",
  },
  interchange_walk_timer: {
    title: "Walk timer",
    purpose: "Start and stop at the stated physical landmarks. Reuse those endpoints for comparable repeat samples.",
    example: "Start at the platform lift door and stop at the destination platform marker.",
  },
  interchange_path_description: {
    title: "Path taken",
    purpose: "Describe signs, turns, gates, lifts and landmarks so the route can be reproduced.",
    example: "Follow ‘Kelana Jaya Line’, pass two gates, then use Lift L2.",
  },
  interchange_notes: {
    title: "Interchange notes",
    purpose: "Record relevant details not captured above, especially waits, obstructions or accessibility constraints.",
    example: "Included a 35-second wait for the lift.",
  },
  exits_checked: {
    title: "Exit area checked",
    purpose: "Area checked means you deliberately reviewed station directories, signs and the accessible concourse. Leave Not checked after only a partial inspection.",
    example: "Do not mark checked after noticing only Exit A on the way to your train.",
  },
  exit_label: {
    title: "Exit label",
    purpose: "Add one record per officially signed public station exit and copy its identifier exactly. Do not record fare gates or unsigned doorways as exits.",
    example: "A, B2 or Pintu C.",
  },
  exit_leads_to: {
    title: "Leads to",
    purpose: "Record the road, building, bus area or landmark directly indicated by signage or verified outside.",
    example: "Jalan Ampang / Avenue K.",
  },
  facilities_checked: {
    title: "Facility checklist completed",
    purpose: "Not checked means blank facilities are missing data. Checklist completed means you deliberately checked every listed category in the surveyed area.",
    example: "Leave Not checked if you only confirmed a toilet and lift.",
  },
  facilities: {
    title: "Facilities",
    purpose: "Select only facilities confirmed present. Parking is general station parking; Park & Ride is a formally designated interchange facility.",
    example: "Select Feeder bus after seeing its stop or station signage.",
  },
  facility_condition_notes: {
    title: "Facility condition notes",
    purpose: "Describe the facility’s location, availability, closure or defects.",
    example: "Toilet at concourse level closed for maintenance.",
  },
  lift_working: {
    title: "Lift working",
    purpose: "Answer for the specific lift or accessible path you checked. Yes means it operated; No means it was unavailable; Unknown means it was not tested.",
    example: "No — platform-to-concourse lift displayed ‘Out of service’.",
  },
  level_boarding: {
    title: "Level boarding",
    purpose: "Whether train floor and platform were approximately level enough to avoid a vertical step. This does not mean there was no horizontal gap.",
    example: "Choose No when boarding requires a noticeable step up.",
  },
  platform_gap_note: {
    title: "Platform gap note",
    purpose: "Describe the observed horizontal or vertical gap, its location and any boarding aid without inventing a measurement.",
    example: "Noticeable horizontal gap at the first carriage; portable ramp available.",
  },
  feeder_bus_routes: {
    title: "Feeder bus routes",
    purpose: "Record route numbers directly seen on station or stop signage. Bus journey collection remains outside this app’s current scope.",
    example: "T850, T851.",
  },
  fare_gate_type: {
    title: "Fare gate type",
    purpose: "Describe the observed gate arrangement or access method.",
    example: "Flap gates with one wide accessible gate; Touch ’n Go/token readers.",
  },
  first_last_train_note: {
    title: "First / last train note",
    purpose: "Record the exact direction, time and source visible on site. Do not infer a full timetable from one sign.",
    example: "Sign states ‘Last train towards Kajang 23:48’.",
  },
});

const state = {
  view: "home",
  session: null,
  routePoints: [],
  routeCaptureReservations: [],
  survey: null,
  stations: [],
  referenceStations: [],
  railReference: null,
  stationDatasetMeta: null,
  recentStationNames: [],
  pendingStationId: null,
  selectedStationSuggestion: null,
  confirmedNearest: null,
  nearestDismissed: false,
  crowding: null,
  routeContext: "on_train",
  lastActionId: null,
  elapsedTimer: null,
  surveyTimer: null,
  surveySaveTimer: null,
  routePhotoCapture: null,
  surveyPhotoCapture: null,
  surveyOpenUiKeys: new Set(),
  downloadUrls: [],
  previewUrls: [],
  previewData: null,
  dataTab: "preview",
  locationIndicatorTimer: null,
};

let toastTimer;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message, { error = false } = {}) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.style.background = error ? "#8a1c16" : "#102a2e";
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 3600);
}

function reportError(error, context = "That action") {
  console.error(error);
  const message = error?.name === "QuotaExceededError"
    ? "Device storage is full. Export data and free space before capturing more."
    : `${context} failed: ${error?.message || "unknown error"}`;
  showToast(message, { error: true });
}

function formatClock(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-MY", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function formatDateTime(iso) {
  if (!iso) return "Unknown time";
  return new Intl.DateTimeFormat("en-MY", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [hours, minutes, seconds % 60].map((value) => String(value).padStart(2, "0")).join(":");
}

function localDateValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function baseCaptureRecord(sessionId, timestamp = nowIso()) {
  const position = geoTracker.snapshot(timestamp);
  const observedAt = geoTracker.lastFix?.captured_at || null;
  return {
    id: uuid(),
    session_id: sessionId,
    ...position,
    gps_observed_at: observedAt,
    gps_samples: [{
      id: uuid(),
      ...position,
      gps_observed_at: observedAt,
    }],
    created_at: timestamp,
    updated_at: timestamp,
    is_deleted: false,
    deleted_at: null,
  };
}

function locationSamples(record) {
  return Array.isArray(record?.gps_samples) && record.gps_samples.length
    ? record.gps_samples
    : [record];
}

function gpsQuality(record) {
  const samples = locationSamples(record);
  const usable = samples
    .filter((sample) => sample?.gps_status === "ok" && Number.isFinite(sample.lat) && Number.isFinite(sample.long))
    .sort((left, right) => {
      const leftAccuracy = Number.isFinite(left.gps_accuracy_m) ? left.gps_accuracy_m : Infinity;
      const rightAccuracy = Number.isFinite(right.gps_accuracy_m) ? right.gps_accuracy_m : Infinity;
      return leftAccuracy - rightAccuracy;
    });
  const candidate = usable[0]
    || [...samples].reverse().find((sample) => Number.isFinite(sample?.lat) && Number.isFinite(sample?.long))
    || samples.at(-1);
  if (!Number.isFinite(candidate?.lat) || !Number.isFinite(candidate?.long)) {
    return { level: "missing", label: "Location unavailable", referenceOnly: true, candidate, sampleCount: samples.length };
  }
  const accuracy = Number.isFinite(candidate.gps_accuracy_m) ? candidate.gps_accuracy_m : null;
  if (candidate.gps_status && candidate.gps_status !== "ok") {
    return {
      level: "wide",
      label: accuracy !== null ? `Stale · ${Math.round(accuracy)} m radius` : "Location stale",
      referenceOnly: true,
      accuracy,
      candidate,
      sampleCount: samples.length,
    };
  }
  const band = locationAccuracyBand(accuracy);
  if (band === "unknown") return {
    level: "unknown", label: "Location radius unknown", referenceOnly: true, accuracy, candidate, sampleCount: samples.length,
  };
  if (band === "narrow") return {
    level: "usable", label: `Narrow · ${Math.round(accuracy)} m radius`, referenceOnly: false, accuracy, candidate, sampleCount: samples.length,
  };
  if (band === "wide") return {
    level: "wide", label: `Wide · ${Math.round(accuracy)} m radius`, referenceOnly: true, accuracy, candidate, sampleCount: samples.length,
  };
  return {
    level: "very-wide", label: `Very wide · ${Math.round(accuracy)} m radius`, referenceOnly: true, accuracy, candidate, sampleCount: samples.length,
  };
}

function routeById(routeId = state.session?.route_id) {
  return findRoute(state.railReference, routeId);
}

function routeForSession(session = state.session) {
  if (!session) return null;
  return routeById(session.route_id)
    || state.railReference?.routes?.find((route) => route.line_code === session.line_code)
    || null;
}

function operatorForRoute(route) {
  return state.railReference?.operators?.find((operator) => operator.id === route?.operator_id) || null;
}

function routeOptionMarkup(selectedId = "") {
  if (!state.railReference) return "";
  return state.railReference.operators.map((operator) => {
    const routes = state.railReference.routes.filter((route) => route.operator_id === operator.id);
    if (!routes.length) return "";
    return `<optgroup label="${escapeHtml(operator.name)}">${routes.map((route) =>
      `<option value="${escapeHtml(route.id)}" ${route.id === selectedId ? "selected" : ""}>${escapeHtml(route.line_code)} · ${escapeHtml(route.name)}</option>`
    ).join("")}</optgroup>`;
  }).join("");
}

function stationOptionMarkup(route, selectedName = "", { placeholder = "Choose station" } = {}) {
  const options = stationsForRoute(route);
  return `<option value="">${escapeHtml(placeholder)}</option>${options.map((station) =>
    `<option value="${escapeHtml(station.canonicalName)}" ${station.canonicalName === selectedName ? "selected" : ""}>${escapeHtml(station.canonicalName)}${station.code ? ` · ${escapeHtml(station.code)}` : ""}</option>`
  ).join("")}`;
}

function showView(name) {
  state.view = name;
  for (const section of $$(".view")) section.classList.add("hidden");
  $(`#${name}-view`)?.classList.remove("hidden");
  const subtitles = {
    home: "Offline field recorder",
    route: state.session ? `${state.session.line_code} · towards ${state.session.destination_station || state.session.direction || "unknown"}` : "Route session",
    survey: state.session ? `${state.session.line_code} · ${state.session.start_station || "Station checklist"}` : "Station checklist",
    export: "Portable CSV and JSON",
  };
  $("#app-subtitle").textContent = subtitles[name] || "Offline field recorder";
  window.scrollTo({ top: 0, behavior: "auto" });
  $("#app").focus({ preventScroll: true });
}

const geoTracker = createGeolocationTracker({
  onChange() {
    renderLocationIndicator();
    if (state.view === "route") renderNearestSuggestion();
  },
});

function renderLocationIndicator() {
  const indicator = $("#gps-indicator");
  const snapshot = geoTracker.snapshot(nowIso());
  const quality = gpsQuality(snapshot);
  const fixAgeSeconds = geoTracker.lastFix
    ? Math.max(0, Math.round((Date.now() - geoTracker.lastFix.captured_at_ms) / 1000))
    : null;
  const isFresh = snapshot.gps_status === "ok";
  indicator.textContent = Number.isFinite(quality.accuracy)
    ? `Location ${Math.round(quality.accuracy)}m${quality.level === "wide" ? " wide" : quality.level === "very-wide" ? " very wide" : isFresh ? "" : " stale"}`
    : Number.isFinite(quality.candidate?.lat) && Number.isFinite(quality.candidate?.long)
      ? quality.label
      : geoTracker.describeStatus(snapshot.gps_status);
  indicator.setAttribute("aria-label", `${indicator.textContent}. Open location accuracy explanation.`);
  indicator.className = `status-pill ${isFresh && quality.level === "usable" ? "status-ok" : isFresh ? "status-stale" : `status-${snapshot.gps_status}`}`;
  indicator.title = "Open location accuracy explanation";
  $("#location-dialog-status").textContent = Number.isFinite(quality.accuracy)
    ? `${quality.label}. Fix age: ${fixAgeSeconds} seconds. Source: not exposed by browser.`
    : `${quality.label}. Source: not exposed by browser.`;
}

async function refreshGpsForRecord(storeName, id) {
  const fresh = await geoTracker.requestFreshFix();
  try {
    const updated = await updateRecord(storeName, id, (record) => {
      const priorSamples = Array.isArray(record.gps_samples) && record.gps_samples.length
        ? record.gps_samples
        : [{
          id: uuid(),
          timestamp: record.timestamp,
          lat: record.lat,
          long: record.long,
          gps_accuracy_m: record.gps_accuracy_m,
          gps_status: record.gps_status,
          gps_observed_at: record.gps_observed_at,
        }];
      const sample = {
        id: uuid(),
        timestamp: nowIso(),
        ...fresh,
        gps_observed_at: fresh.gps_status === "ok" ? geoTracker.lastFix?.captured_at || nowIso() : null,
        observation_context: record.observation_context || null,
        evidence_level: record.evidence_level || null,
        gps_reference_only: fresh.gps_status !== "ok"
          || !Number.isFinite(fresh.gps_accuracy_m)
          || fresh.gps_accuracy_m > 50,
      };
      return {
        ...record,
        gps_samples: [...priorSamples, sample],
        updated_at: nowIso(),
      };
    });
    if (storeName === "route_points" && state.session) {
      state.routePoints = await getRecordsBySession("route_points", state.session.id);
      if (state.view === "route") renderRoute();
    }
    if (storeName === "station_surveys" && state.survey?.id === id) {
      state.survey = hydrateSurvey({
        ...updated,
        ...state.survey,
        gps_samples: updated.gps_samples,
        photo_ids: [...new Set([...(updated.photo_ids || []), ...(state.survey.photo_ids || [])])],
      });
    }
  } catch (error) {
    console.warn("Late location update could not be saved", error);
  }
}

async function init() {
  bindStaticEvents();
  try {
    await openTransitDB();
  } catch (error) {
    reportError(error, "Local database startup");
    return;
  }

  try {
    const [dataset, railReference] = await Promise.all([
      loadStationDataset(),
      loadRailReference(),
    ]);
    state.railReference = railReference;
    state.stations = stationsFromRailReference(railReference, dataset.stations);
    state.referenceStations = stationsFromRailReference(railReference);
    state.stationDatasetMeta = dataset.meta;
  } catch (error) {
    reportError(error, "Station reference loading");
  }

  geoTracker.start();
  clearInterval(state.locationIndicatorTimer);
  state.locationIndicatorTimer = setInterval(renderLocationIndicator, 5_000);
  registerServiceWorker();
  requestDurableStorage();
  await refreshRecentStationNames();
  await renderHome();
  resumePendingPhotoAnalysis().catch((error) => {
    console.warn("Pending photo analysis could not be resumed", error);
  });
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http")) return;
  try {
    await navigator.serviceWorker.register("./service-worker.js");
  } catch (error) {
    console.warn("Service worker registration failed", error);
  }
}

async function requestDurableStorage() {
  try {
    await navigator.storage?.persist?.();
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate?.quota) return;
    const usedPercent = Math.round(((estimate.usage || 0) / estimate.quota) * 100);
    $("#storage-status").textContent = usedPercent >= 80
      ? `Storage is ${usedPercent}% full — export before fieldwork.`
      : `Local storage used: ${usedPercent}%`;
  } catch {
    // Storage estimates are optional and must never block capture.
  }
}

async function refreshRecentStationNames() {
  const points = await getAllRecords("route_points");
  state.recentStationNames = points
    .filter((point) => !point.is_deleted && point.station_name)
    .sort((left, right) => String(right.timestamp).localeCompare(String(left.timestamp)))
    .map((point) => point.station_name)
    .filter((name, index, all) => all.indexOf(name) === index)
    .slice(0, 20);
}

async function renderHome() {
  showView("home");
  state.session = null;
  state.routePoints = [];
  state.routeCaptureReservations = [];
  state.lastActionId = null;
  state.survey = null;
  clearInterval(state.elapsedTimer);
  clearInterval(state.surveyTimer);
  clearTimeout(state.surveySaveTimer);
  clearPreviewUrls();
  state.previewData = null;
  const openSessions = await getOpenSessions();
  const resumeSection = $("#resume-section");
  const resumeList = $("#resume-list");
  resumeSection.classList.toggle("hidden", openSessions.length === 0);
  resumeList.innerHTML = openSessions.map((session) => `
    <div class="resume-item">
      <div>
        <strong>${escapeHtml(session.mode === "route" ? "Route Collection" : "Station Survey")} · ${escapeHtml(session.route_name || session.line_code || "Mixed")}</strong>
        <span>${escapeHtml(formatDateTime(session.started_at))}${session.direction ? ` · ${escapeHtml(session.direction)}` : ""}</span>
      </div>
      <div class="resume-actions">
        <button type="button" data-resume-id="${escapeHtml(session.id)}">Resume</button>
        <button class="resume-remove" type="button" data-remove-session-id="${escapeHtml(session.id)}">Remove</button>
      </div>
    </div>
  `).join("");
}

async function removeUnfinishedSession(sessionId) {
  const session = await getRecord("sessions", sessionId);
  if (!session || session.ended_at || session.is_deleted) {
    showToast("That unfinished session is no longer available.", { error: true });
    return;
  }
  const label = `${session.mode === "route" ? "Route Collection" : "Station Survey"} from ${formatDateTime(session.started_at)}`;
  if (!window.confirm(`Permanently remove ${label}? All observations and photos in it will be deleted from this device. This cannot be undone unless you already have an exported backup.`)) return;

  clearTimeout(state.surveySaveTimer);
  if (state.survey?.session_id === sessionId) state.survey = null;
  if (state.session?.id === sessionId) state.session = null;
  state.routeCaptureReservations = [];
  state.lastActionId = null;
  const result = await deleteUnfinishedSession(sessionId);
  await refreshRecentStationNames();
  await renderHome();
  showToast(`Removed the unfinished session and ${result.total_records - 1} captured item${result.total_records === 2 ? "" : "s"}.`);
}

function openSessionDialog(mode) {
  $("#session-form").reset();
  $("#session-mode").value = mode;
  $("#session-dialog-title").textContent = mode === "route" ? "Start route collection" : "Start station survey";
  $("#session-line").innerHTML = routeOptionMarkup("rapid-kl-py");
  $("#session-day-type").value = [0, 6].includes(new Date().getDay()) ? "weekend" : "weekday";
  $("#session-service-period").value = "unknown";
  $("#session-context").value = mode === "route" ? "on_train" : "platform";
  $("#session-start-label").firstChild.textContent = mode === "route" ? "Starting at station\n" : "Station to survey\n";
  $("#session-direction-label").firstChild.textContent = mode === "route"
    ? "Travelling towards station\n"
    : "Initial train direction to sample (optional)\n";
  $("#session-direction-label").classList.remove("hidden");
  $("#session-direction").required = mode === "route";
  populateSessionStations();
  $("#session-dialog").showModal();
}

function populateSessionStations() {
  const route = routeById($("#session-line").value);
  const previousStart = $("#session-start").value;
  const previousDestination = $("#session-direction").value;
  $("#session-start").innerHTML = stationOptionMarkup(route, previousStart, {
    placeholder: $("#session-mode").value === "route" ? "Choose starting station" : "Choose station",
  });
  $("#session-direction").innerHTML = stationOptionMarkup(route, previousDestination, {
    placeholder: "Choose destination station",
  });
  const firstDirection = route?.directions?.[0]?.stations || [];
  if ($("#session-mode").value === "route" && !$("#session-direction").value && firstDirection.length) {
    $("#session-direction").value = firstDirection.at(-1).canonicalName;
  }
}

function chooseDefaultSessionDestination() {
  if ($("#session-mode").value !== "route") return;
  const route = routeById($("#session-line").value);
  const start = $("#session-start").value;
  const direction = route?.directions?.find((candidate) =>
    candidate.stations?.at(-1)?.canonicalName !== start
  );
  if (direction?.stations?.length) {
    $("#session-direction").value = direction.stations.at(-1).canonicalName;
  }
}

async function startSessionFromForm() {
  const timestamp = nowIso();
  const sessionPosition = geoTracker.snapshot(timestamp);
  const route = routeById($("#session-line").value);
  const operator = operatorForRoute(route);
  const mode = $("#session-mode").value;
  const startStation = $("#session-start").value;
  const destinationStation = $("#session-direction").value;
  const observationContext = $("#session-context").value;
  const sessionGpsReferenceOnly = gpsQuality(sessionPosition).referenceOnly;
  if (!route || !startStation || (mode === "route" && !destinationStation)) {
    showToast("Choose a route and station before starting.", { error: true });
    return;
  }
  const session = {
    id: uuid(),
    started_at: timestamp,
    ended_at: null,
    timestamp,
    ...sessionPosition,
    gps_observed_at: geoTracker.lastFix?.captured_at || null,
    gps_reference_only: sessionGpsReferenceOnly,
    gps_samples: [{
      id: uuid(),
      ...sessionPosition,
      gps_observed_at: geoTracker.lastFix?.captured_at || null,
      observation_context: observationContext,
      evidence_level: "direct_observation",
      gps_reference_only: sessionGpsReferenceOnly,
    }],
    mode,
    route_id: route.id,
    route_name: route.name,
    operator_id: operator?.id || route.operator_id,
    operator_name: operator?.name || null,
    line_code: route.line_code,
    start_station: startStation,
    destination_station: destinationStation || null,
    direction: destinationStation || "",
    service_date: localDateValue(),
    day_type: $("#session-day-type").value,
    service_period: $("#session-service-period").value,
    observation_context: observationContext,
    evidence_level: "direct_observation",
    free_note: $("#session-note").value.trim(),
    created_at: timestamp,
    updated_at: timestamp,
    is_deleted: false,
    deleted_at: null,
  };

  try {
    await putRecord("sessions", session);
    state.session = session;
    $("#session-dialog").close();
    refreshGpsForRecord("sessions", session.id);
    if (session.mode === "route") await openRouteSession(session);
    else await openSurveySession(session);
  } catch (error) {
    reportError(error, "Session start");
  }
}

async function resumeSession(id) {
  const session = await getRecord("sessions", id);
  if (!session) return showToast("That session is no longer available.", { error: true });
  state.session = session;
  if (session.mode === "route") await openRouteSession(session);
  else if (session.mode === "station") await openSurveySession(session);
}

async function endCurrentSession() {
  if (!state.session) return;
  const timestamp = nowIso();
  state.session = await updateRecord("sessions", state.session.id, (session) => ({
    ...session,
    ended_at: timestamp,
    updated_at: timestamp,
  }));
  await renderHome();
  showToast("Session ended and saved.");
}

async function openRouteSession(session) {
  state.session = session;
  state.routePoints = await getRecordsBySession("route_points", session.id);
  state.routeCaptureReservations = [];
  state.lastActionId = null;
  state.confirmedNearest = null;
  state.nearestDismissed = false;
  state.crowding = [...state.routePoints]
    .filter((point) => !point.is_deleted && point.event_type === "station_arrival")
    .sort((left, right) => String(right.timestamp).localeCompare(String(left.timestamp)))[0]?.crowding || null;
  state.routeContext = [...state.routePoints]
    .filter((point) => !point.is_deleted && point.observation_context)
    .sort((left, right) => String(right.timestamp).localeCompare(String(left.timestamp)))[0]?.observation_context
    || session.observation_context
    || "on_train";
  $("#route-log-panel").open = false;
  showView("route");
  renderRoute();
  clearInterval(state.elapsedTimer);
  state.elapsedTimer = setInterval(updateElapsed, 1000);
  updateElapsed();
  requestWakeLock();
}

async function requestWakeLock() {
  try {
    await navigator.wakeLock?.request?.("screen");
  } catch {
    // Wake lock is an enhancement; persistence never depends on it.
  }
}

function updateElapsed() {
  if (!state.session) return;
  const seconds = (Date.now() - Date.parse(state.session.started_at)) / 1000;
  $("#route-elapsed").textContent = formatDuration(seconds);
}

function activeRoutePoints() {
  return state.routePoints.filter((point) => !point.is_deleted);
}

function latestStationPoint() {
  return [...activeRoutePoints()]
    .sort((left, right) => String(right.timestamp).localeCompare(String(left.timestamp)))
    .find((point) => point.event_type === "station_arrival");
}

function latestStationForCapture() {
  return [...activeRoutePoints(), ...state.routeCaptureReservations]
    .sort((left, right) =>
      String(right.timestamp).localeCompare(String(left.timestamp))
      || String(right.id).localeCompare(String(left.id))
    )
    .find((point) => point.event_type === "station_arrival");
}

function routeIsPaused() {
  const pauseEvents = activeRoutePoints()
    .filter((point) => point.event_type === "pause" || point.event_type === "resume")
    .sort((left, right) => String(left.timestamp).localeCompare(String(right.timestamp)));
  return pauseEvents.at(-1)?.event_type === "pause";
}

function renderRoute() {
  const route = routeForSession();
  if (document.activeElement !== $("#route-line-picker")) {
    $("#route-line-picker").innerHTML = routeOptionMarkup(route?.id || "");
    $("#route-line-picker").value = route?.id || "";
  }
  if (document.activeElement !== $("#route-direction")) {
    $("#route-direction").innerHTML = stationOptionMarkup(route, state.session?.destination_station || state.session?.direction, {
      placeholder: "Choose destination",
    });
  }
  if (document.activeElement !== $("#route-start-picker")) {
    $("#route-start-picker").innerHTML = stationOptionMarkup(route, state.session?.start_station, {
      placeholder: "Choose current station",
    });
  }
  const points = activeRoutePoints().sort((left, right) =>
    String(right.timestamp).localeCompare(String(left.timestamp)) || String(right.id).localeCompare(String(left.id)),
  );
  const hopByArrival = new Map(
    deriveRouteMetrics(points).hops.map((hop) => [hop.to_id, hop.hop_seconds]),
  );
  $("#route-count").textContent = `${points.length} point${points.length === 1 ? "" : "s"}`;
  $("#route-empty").classList.toggle("hidden", points.length > 0);
  $("#route-log").innerHTML = points.map((point) => {
    const detail = point.event_type === "station_arrival"
      ? point.station_name || "Name pending — tap to edit"
      : ROUTE_LABELS[point.event_type] || point.event_type;
    const sub = point.event_type === "anomaly"
      ? `${point.anomaly_type || "other"}${point.note ? ` · ${point.note}` : ""}`
      : point.note
        || (!point.station_name && point.reference_station_name
          ? `Reference suggestion: ${point.reference_station_name}`
          : point.station_name && point.event_type !== "station_arrival" ? point.station_name : "");
    const gps = gpsQuality(point);
    return `
      <li class="event-item">
        <button type="button" data-edit-point="${escapeHtml(point.id)}" aria-label="Edit ${escapeHtml(detail)}">
          <span class="event-time">${escapeHtml(formatClock(point.timestamp))}</span>
          <span class="event-detail">
            <strong class="${point.event_type === "station_arrival" && !point.station_name ? "pending-name" : ""}">${escapeHtml(detail)}</strong>
            ${sub ? `<span>${escapeHtml(sub)}</span>` : ""}
          </span>
          <span class="event-badges">
            ${hopByArrival.has(point.id) ? `<span class="event-badge">hop ${escapeHtml(hopByArrival.get(point.id))}s</span>` : ""}
            ${point.crowding ? `<span class="event-badge">${escapeHtml(point.crowding)}</span>` : ""}
            ${point.photo_ids?.length ? `<span class="event-badge">${point.photo_ids.length} photo</span>` : ""}
            <span class="event-badge gps-${escapeHtml(gps.level)}">${escapeHtml(gps.label)}</span>
            ${point.observation_context ? `<span class="event-badge">${escapeHtml(OBSERVATION_CONTEXT_LABELS[point.observation_context] || point.observation_context)}</span>` : ""}
          </span>
        </button>
      </li>`;
  }).join("");

  $("#pause-resume").textContent = routeIsPaused() ? "Resume" : "Pause";
  $("#pause-resume").dataset.event = routeIsPaused() ? "resume" : "pause";
  $("#undo-route").disabled = !state.lastActionId;
  for (const button of $$("[data-crowding]")) {
    const active = button.dataset.crowding === state.crowding;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  for (const button of $$("[data-route-context]")) {
    const active = button.dataset.routeContext === state.routeContext;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  const expected = expectedStations(route, {
    startName: state.session?.start_station,
    destinationName: state.session?.destination_station || state.session?.direction,
    lastStationName: latestStationPoint()?.station_name || latestStationPoint()?.reference_station_name,
    limit: 3,
  });
  $("#expected-stations").innerHTML = expected.length
    ? `<span>Expected</span>${expected.map((station, index) => `<button type="button" class="${index === 0 ? "primary-expected" : ""}" data-capture-station-name="${escapeHtml(station.canonicalName)}">${escapeHtml(station.canonicalName)}</button>`).join("")}`
    : "";
  $("#capture-photo").disabled = !latestStationPoint();
  renderNearestSuggestion();
}

function renderNearestSuggestion() {
  const banner = $("#nearest-banner");
  const fix = geoTracker.lastFix;
  const nearest = fix ? nearestStation(state.referenceStations, fix.lat, fix.long) : null;
  const accuracy = Number.isFinite(fix?.gps_accuracy_m) ? fix.gps_accuracy_m : null;
  const fixIsFresh = Number.isFinite(fix?.captured_at_ms) && Date.now() - fix.captured_at_ms <= 30_000;
  const suitableContext = state.routeContext !== "on_train";
  if (!nearest || geoTracker.status !== "ok" || !fixIsFresh || !suitableContext || accuracy === null || accuracy > 200 || nearest.distanceMeters > 500 || state.confirmedNearest || state.nearestDismissed) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  banner.dataset.stationName = nearest.station.canonicalName;
  $("#nearest-text").textContent = `Location reference: ${nearest.station.canonicalName} is ${Math.round(nearest.distanceMeters)} m away (${Math.round(accuracy)} m reported radius).`;
}

async function captureRouteEvent(eventType, extras = {}) {
  if (!state.session) return null;
  const timestamp = nowIso();
  const recentStation = latestStationForCapture();
  const base = baseCaptureRecord(state.session.id, timestamp);
  const route = routeForSession();
  const record = {
    ...base,
    event_type: eventType,
    station_name: eventType === "station_arrival" ? null : recentStation?.station_name || null,
    station_code: eventType === "station_arrival" ? null : recentStation?.station_code || null,
    reference_station_name: eventType === "station_arrival"
      ? null
      : recentStation?.reference_station_name || null,
    reference_station_code: eventType === "station_arrival"
      ? null
      : recentStation?.reference_station_code || null,
    identity_source: eventType === "station_arrival" ? null : recentStation?.identity_source || null,
    identity_evidence_level: eventType === "station_arrival"
      ? null
      : recentStation?.identity_evidence_level || null,
    line_code: state.session.line_code,
    route_id: state.session.route_id || route?.id || null,
    route_name: state.session.route_name || route?.name || null,
    operator_id: state.session.operator_id || route?.operator_id || null,
    destination_station: state.session.destination_station || state.session.direction || null,
    observation_context: state.routeContext,
    evidence_level: "direct_observation",
    gps_reference_only: gpsQuality(base).referenceOnly,
    gps_samples: base.gps_samples.map((sample) => ({
      ...sample,
      observation_context: state.routeContext,
      evidence_level: "direct_observation",
      gps_reference_only: gpsQuality(sample).referenceOnly,
    })),
    anomaly_type: null,
    crowding: eventType === "station_arrival" ? state.crowding : null,
    note: null,
    photo_ids: [],
    ...extras,
  };

  state.routeCaptureReservations.push(record);
  try {
    await putRecord("route_points", record);
    state.routeCaptureReservations = state.routeCaptureReservations.filter((item) => item.id !== record.id);
    state.routePoints.push(record);
    state.lastActionId = record.id;
    renderRoute();
    refreshGpsForRecord("route_points", record.id);
    return record;
  } catch (error) {
    state.routeCaptureReservations = state.routeCaptureReservations.filter((item) => item.id !== record.id);
    reportError(error, "Event capture");
    return null;
  }
}

async function captureStationArrival(suggestedName = "") {
  const route = routeForSession();
  const confirmedName = state.confirmedNearest?.canonicalName || "";
  if (!suggestedName && state.confirmedNearest?.canonicalName) {
    suggestedName = state.confirmedNearest.canonicalName;
  }
  const suggested = stationsForRoute(route).find((station) => station.canonicalName === suggestedName) || null;
  const referenceStation = suggested || expectedStations(route, {
    startName: state.session?.start_station,
    destinationName: state.session?.destination_station || state.session?.direction,
    lastStationName: latestStationForCapture()?.station_name || latestStationForCapture()?.reference_station_name,
    limit: 1,
  })[0] || null;
  const record = await captureRouteEvent("station_arrival", {
    station_name: suggested?.canonicalName || null,
    station_code: suggested?.code || null,
    reference_station_name: referenceStation?.canonicalName || null,
    reference_station_code: referenceStation?.code || null,
    identity_source: suggested
      ? "route_reference_confirmed"
      : referenceStation ? "route_reference_suggestion" : "unresolved",
    identity_evidence_level: "reference_only",
  });
  if (!record) return;
  state.confirmedNearest = null;
  if (suggested) {
    state.recentStationNames = [suggested.canonicalName, ...state.recentStationNames.filter((item) => item !== suggested.canonicalName)].slice(0, 20);
    renderRoute();
    showToast(`${suggested.canonicalName} saved.`);
    return;
  }
  if (confirmedName) state.nearestDismissed = true;
  state.pendingStationId = null;
  renderRoute();
  showToast("Station time saved. Tap the pending log row to add its name when safe.");
}

async function saveRouteHeader(options = {}) {
  if (!state.session) return;
  const startWasProvided = Object.prototype.hasOwnProperty.call(options, "startStation");
  const route = routeById($("#route-line-picker").value);
  const operator = operatorForRoute(route);
  const destination = $("#route-direction").value;
  const selectedStart = startWasProvided
    ? options.startStation
    : $("#route-start-picker").value || state.session.start_station;
  if (!route) return;
  try {
    state.session = await updateRecord("sessions", state.session.id, (session) => ({
      ...session,
      route_id: route.id,
      route_name: route.name,
      operator_id: operator?.id || route.operator_id,
      operator_name: operator?.name || null,
      line_code: route.line_code,
      start_station: selectedStart || null,
      destination_station: destination || null,
      direction: destination || "",
      updated_at: nowIso(),
    }));
    $("#app-subtitle").textContent = `${route.line_code} · towards ${destination || "unknown"}`;
    renderRoute();
  } catch (error) {
    reportError(error, "Route header update");
  }
}

async function handleRoutePickerChange() {
  const route = routeById($("#route-line-picker").value);
  const latestName = latestStationForCapture()?.station_name
    || latestStationForCapture()?.reference_station_name
    || "";
  const startStation = stationsForRoute(route).find((station) =>
    station.canonicalName === latestName
  )?.canonicalName || null;
  const endpoint = route?.directions?.[0]?.stations?.at(-1)?.canonicalName || "";
  $("#route-start-picker").innerHTML = stationOptionMarkup(route, startStation, {
    placeholder: "Choose current station",
  });
  $("#route-start-picker").value = startStation || "";
  $("#route-direction").innerHTML = stationOptionMarkup(route, endpoint, { placeholder: "Choose destination" });
  $("#route-direction").value = endpoint;
  await saveRouteHeader({ startStation });
}

function renderStationSuggestions(query = "") {
  const suggestions = searchStations(state.stations, query, {
    recentStationNames: state.recentStationNames,
    limit: 7,
  });
  $("#station-suggestions").innerHTML = suggestions.map((station) => `
    <button class="station-suggestion" type="button" data-station-value="${escapeHtml(station.canonicalName)}">
      <span>${escapeHtml(station.canonicalName)}</span>
      <small>${escapeHtml(station.codeList.join(" · ") || station.lines.join(" · ") || "No code")}</small>
    </button>
  `).join("");
}

async function savePendingStationName() {
  const name = $("#station-name-input").value.trim();
  if (!name || !state.pendingStationId) {
    showToast("Enter a station name, or choose Later.", { error: true });
    return false;
  }
  const suggestion = state.selectedStationSuggestion?.canonicalName === name
    ? state.selectedStationSuggestion
    : stationsForRoute(routeForSession()).find((station) => station.canonicalName === name) || null;
  const code = suggestion?.codes?.[state.session.line_code] || suggestion?.code || null;
  const identityEvidence = $("#station-name-evidence").value;
  try {
    await updateRecord("route_points", state.pendingStationId, (record) => ({
      ...record,
      station_name: name,
      station_code: code,
      reference_station_name: record.reference_station_name || suggestion?.canonicalName || null,
      reference_station_code: record.reference_station_code || code || null,
      identity_source: suggestion
        ? identityEvidence === "direct_observation" ? "route_reference_confirmed" : "route_reference"
        : identityEvidence === "direct_observation" ? "typed_observation" : "recalled_observation",
      identity_evidence_level: identityEvidence,
      updated_at: nowIso(),
    }));
    state.routePoints = await getRecordsBySession("route_points", state.session.id);
    state.recentStationNames = [name, ...state.recentStationNames.filter((item) => item !== name)].slice(0, 20);
    state.pendingStationId = null;
    state.confirmedNearest = null;
    $("#station-dialog").close();
    renderRoute();
    return true;
  } catch (error) {
    reportError(error, "Station name save");
    return false;
  }
}

function openRoutePhotoPicker(parentRecordId = latestStationPoint()?.id) {
  const parentRecord = state.routePoints.find((point) =>
    point.id === parentRecordId && !point.is_deleted && point.event_type === "station_arrival"
  );
  if (!parentRecord) {
    showToast("Capture a station before attaching a photo.", { error: true });
    return null;
  }
  const timestamp = nowIso();
  state.routePhotoCapture = {
    timestamp,
    position: geoTracker.snapshot(timestamp),
    gpsObservedAt: geoTracker.lastFix?.captured_at || null,
    observationContext: state.routeContext,
    parentRecordId: parentRecord.id,
    parentReady: null,
  };
  $("#route-photo-input").click();
  return state.routePhotoCapture;
}

async function undoLastRouteAction() {
  if (!state.lastActionId) return;
  const id = state.lastActionId;
  try {
    await softDeleteRecord("route_points", id);
    state.routePoints = await getRecordsBySession("route_points", state.session.id);
    state.lastActionId = null;
    renderRoute();
    showToast("Last action removed. It remains in exports as a tombstone.");
  } catch (error) {
    reportError(error, "Undo");
  }
}

function openEditDialog(id) {
  const point = state.routePoints.find((item) => item.id === id);
  if (!point) return;
  $("#edit-id").value = point.id;
  $("#edit-station-name").value = point.station_name || "";
  $("#edit-identity-evidence").value = point.identity_evidence_level || "direct_observation";
  $("#edit-note").value = point.note || "";
  $("#edit-station-name-label").classList.toggle("hidden", point.event_type !== "station_arrival");
  $("#edit-identity-evidence-label").classList.toggle("hidden", point.event_type !== "station_arrival");
  $("#edit-dialog").showModal();
}

function openPendingStationDialog(id) {
  const point = state.routePoints.find((item) => item.id === id);
  if (!point || point.event_type !== "station_arrival") return;
  state.pendingStationId = id;
  state.selectedStationSuggestion = null;
  $("#station-name-input").value = point.station_name || "";
  $("#station-name-evidence").value = point.identity_evidence_level || "reference_only";
  renderStationSuggestions(point.station_name || "");
  $("#station-dialog").showModal();
  $("#station-name-input").focus();
}

async function saveEditedPoint() {
  const id = $("#edit-id").value;
  const stationName = $("#edit-station-name").value.trim() || null;
  const station = stationsForRoute(routeForSession()).find((item) => item.canonicalName === stationName);
  const identityEvidence = $("#edit-identity-evidence").value;
  try {
    await updateRecord("route_points", id, (record) => ({
      ...record,
      station_name: record.event_type === "station_arrival" ? stationName : record.station_name,
      station_code: record.event_type === "station_arrival" ? station?.code || null : record.station_code,
      reference_station_name: record.event_type === "station_arrival"
        ? record.reference_station_name || station?.canonicalName || null
        : record.reference_station_name,
      reference_station_code: record.event_type === "station_arrival"
        ? record.reference_station_code || station?.code || null
        : record.reference_station_code,
      identity_source: record.event_type === "station_arrival"
        ? station
          ? identityEvidence === "direct_observation" ? "route_reference_confirmed" : "route_reference"
          : identityEvidence === "direct_observation" ? "typed_observation" : "recalled_observation"
        : record.identity_source,
      identity_evidence_level: record.event_type === "station_arrival"
        ? identityEvidence
        : record.identity_evidence_level,
      note: $("#edit-note").value.trim() || null,
      updated_at: nowIso(),
    }));
    state.routePoints = await getRecordsBySession("route_points", state.session.id);
    $("#edit-dialog").close();
    renderRoute();
  } catch (error) {
    reportError(error, "Log edit");
  }
}

async function deleteEditedPoint() {
  const id = $("#edit-id").value;
  try {
    await softDeleteRecord("route_points", id);
    state.routePoints = await getRecordsBySession("route_points", state.session.id);
    $("#edit-dialog").close();
    renderRoute();
    showToast("Entry removed and retained as an export tombstone.");
  } catch (error) {
    reportError(error, "Entry deletion");
  }
}

function findByteSequence(bytes, sequence) {
  outer: for (let index = 0; index <= bytes.length - sequence.length; index += 1) {
    for (let offset = 0; offset < sequence.length; offset += 1) {
      if (bytes[index + offset] !== sequence[offset]) continue outer;
    }
    return index;
  }
  return -1;
}

function parseExifGpsBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  const marker = findByteSequence(bytes, [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  let tiff = marker >= 0 ? marker + 6 : findByteSequence(bytes, [0x49, 0x49, 0x2a, 0x00]);
  if (tiff < 0) tiff = findByteSequence(bytes, [0x4d, 0x4d, 0x00, 0x2a]);
  if (tiff < 0) return null;
  const view = new DataView(buffer);
  const endianMark = String.fromCharCode(bytes[tiff], bytes[tiff + 1]);
  const little = endianMark === "II";
  if (!little && endianMark !== "MM") return null;

  const u16 = (offset) => view.getUint16(tiff + offset, little);
  const u32 = (offset) => view.getUint32(tiff + offset, little);
  if (u16(2) !== 42) return null;

  const findEntry = (ifdOffset, wantedTag) => {
    const count = u16(ifdOffset);
    for (let index = 0; index < count; index += 1) {
      const entryOffset = ifdOffset + 2 + index * 12;
      if (u16(entryOffset) === wantedTag) {
        return {
          offset: entryOffset,
          type: u16(entryOffset + 2),
          count: u32(entryOffset + 4),
          valueOffset: u32(entryOffset + 8),
        };
      }
    }
    return null;
  };

  const ifd0 = u32(4);
  const gpsPointer = findEntry(ifd0, 0x8825);
  if (!gpsPointer) return null;
  const gpsIfd = gpsPointer.valueOffset;

  const asciiValue = (tag) => {
    const entry = findEntry(gpsIfd, tag);
    if (!entry || entry.type !== 2 || entry.count < 1) return null;
    const byteOffset = entry.count <= 4 ? tiff + entry.offset + 8 : tiff + entry.valueOffset;
    return String.fromCharCode(bytes[byteOffset] || 0).toUpperCase();
  };
  const rationals = (tag) => {
    const entry = findEntry(gpsIfd, tag);
    if (!entry || entry.type !== 5 || entry.count < 3) return null;
    const values = [];
    for (let index = 0; index < 3; index += 1) {
      const offset = entry.valueOffset + index * 8;
      const denominator = u32(offset + 4);
      if (!denominator) return null;
      values.push(u32(offset) / denominator);
    }
    return values;
  };

  const latValues = rationals(0x0002);
  const longValues = rationals(0x0004);
  const latRef = asciiValue(0x0001);
  const longRef = asciiValue(0x0003);
  if (!latValues || !longValues || !latRef || !longRef) return null;
  const decimal = ([degrees, minutes, seconds]) => degrees + minutes / 60 + seconds / 3600;
  const lat = decimal(latValues) * (latRef === "S" ? -1 : 1);
  const long = decimal(longValues) * (longRef === "W" ? -1 : 1);
  if (!Number.isFinite(lat) || !Number.isFinite(long)) return null;
  return { lat, long };
}

async function extractExifGps(file) {
  try {
    const result = parseExifGpsBuffer(await file.arrayBuffer());
    return result
      ? { exif_lat: result.lat, exif_long: result.long, exif_gps_status: "ok" }
      : { exif_lat: null, exif_long: null, exif_gps_status: "missing" };
  } catch (error) {
    console.warn("EXIF GPS parsing failed", error);
    return { exif_lat: null, exif_long: null, exif_gps_status: "unreadable" };
  }
}

async function resumePendingPhotoAnalysis() {
  const photos = await getAllRecords("photos");
  for (const photo of photos) {
    if (photo.is_deleted || photo.exif_gps_status !== "pending" || !(photo.blob instanceof Blob)) continue;
    const exif = await extractExifGps(photo.blob);
    await updateRecord("photos", photo.id, (record) => ({
      ...record,
      ...exif,
      updated_at: nowIso(),
    }));
  }
}

async function savePhoto(file, parentStoreName, parentRecord, captureContext = null) {
  const timestamp = captureContext?.timestamp || nowIso();
  const position = captureContext?.position || geoTracker.snapshot(timestamp);
  const photo = {
    id: uuid(),
    session_id: parentRecord.session_id || state.session?.id || null,
    ...position,
    gps_observed_at: captureContext?.gpsObservedAt || geoTracker.lastFix?.captured_at || null,
    created_at: timestamp,
    updated_at: timestamp,
    is_deleted: false,
    deleted_at: null,
    blob: file,
    original_name: file.name || `photo-${timestamp}.jpg`,
    mime_type: file.type || "application/octet-stream",
    size_bytes: file.size,
    caption: "",
    linked_station_name: parentRecord.station_name || null,
    linked_record_id: parentRecord.id,
    observation_context: captureContext?.observationContext || parentRecord.observation_context || state.routeContext || null,
    evidence_level: "direct_observation",
    gps_reference_only: gpsQuality(position).referenceOnly,
    gps_samples: [{
      id: uuid(),
      ...position,
      gps_observed_at: captureContext?.gpsObservedAt || geoTracker.lastFix?.captured_at || null,
      observation_context: captureContext?.observationContext || parentRecord.observation_context || state.routeContext || null,
      evidence_level: "direct_observation",
      gps_reference_only: gpsQuality(position).referenceOnly,
    }],
    exif_lat: null,
    exif_long: null,
    exif_gps_status: "pending",
  };

  try {
    const parent = await putPhotoWithLink(photo, parentStoreName, parentRecord.id);
    if (parentStoreName === "route_points") {
      state.routePoints = await getRecordsBySession("route_points", state.session.id);
      renderRoute();
    } else {
      if (state.survey?.id === parent.id) {
        const localSurvey = state.survey;
        const gpsSamples = new Map();
        for (const sample of [...(parent.gps_samples || []), ...(localSurvey.gps_samples || [])]) {
          gpsSamples.set(sample.id || `${sample.timestamp}:${sample.gps_observed_at}`, sample);
        }
        state.survey = hydrateSurvey({
          ...parent,
          ...localSurvey,
          gps_samples: [...gpsSamples.values()],
          photo_ids: [...new Set([...(parent.photo_ids || []), ...(localSurvey.photo_ids || [])])],
        });
        clearTimeout(state.surveySaveTimer);
        await saveSurveyNow();
        renderSurveyForm();
      }
    }
    showToast("Photo saved. Reading embedded location metadata…");
    const exif = await extractExifGps(file);
    await updateRecord("photos", photo.id, (record) => ({ ...record, ...exif, updated_at: nowIso() }));
    refreshGpsForRecord("photos", photo.id);
    showToast(`Photo saved${exif.exif_gps_status === "ok" ? " with embedded coordinates" : ""}.`);
  } catch (error) {
    reportError(error, "Photo save");
  }
}

function createSurveyDraft(sessionId) {
  const timestamp = nowIso();
  const base = baseCaptureRecord(sessionId, timestamp);
  const route = routeForSession();
  const station = stationsForRoute(route).find((item) => item.canonicalName === state.session?.start_station);
  return {
    ...base,
    route_id: route?.id || state.session?.route_id || null,
    route_name: route?.name || state.session?.route_name || null,
    operator_id: route?.operator_id || state.session?.operator_id || null,
    station_name: state.session?.start_station || "",
    station_code: station?.code || "",
    reference_station_name: state.session?.start_station || "",
    reference_station_code: station?.code || "",
    identity_source: "route_reference",
    identity_evidence_level: "reference_only",
    line_codes: state.session?.line_code ? [state.session.line_code] : [],
    observation_context: state.session?.observation_context || "platform",
    evidence_level: "reference_only",
    gps_reference_only: gpsQuality(base).referenceOnly,
    gps_samples: base.gps_samples.map((sample) => ({
      ...sample,
      observation_context: state.session?.observation_context || "platform",
      evidence_level: "direct_observation",
      gps_reference_only: gpsQuality(sample).referenceOnly,
    })),
    service_destination: state.session?.destination_station || "",
    service_platform_location: "",
    service_observation_period: state.session?.service_period || "unknown",
    train_arrivals: [],
    platform_type: null,
    operational_status: "unknown",
    interchanges: [],
    interchanges_checked: false,
    exits: [],
    exits_checked: false,
    facilities: [],
    facilities_checked: false,
    facility_condition_notes: "",
    accessibility: {
      lift_working: null,
      level_boarding: null,
      platform_gap_note: "",
    },
    feeder_bus_routes: [],
    fare_gate_type: "",
    first_last_train_note: "",
    photo_ids: [],
    is_complete: false,
    completed_at: null,
  };
}

function hydrateSurvey(survey) {
  return {
    ...survey,
    line_codes: Array.isArray(survey.line_codes) ? survey.line_codes : [],
    interchanges: (survey.interchanges || []).map((interchange) => ({
      to_line: "", to_route_id: "", transfer_type: null, walk_seconds: null, covered: null,
      from_location: "", to_location: "", mobility_mode: null,
      walk_condition: null, path_description: "", notes: "", walk_samples: [],
      _walk_started_at: null, is_excluded: false, ...interchange,
      id: interchange.id || uuid(),
    })),
    exits: (survey.exits || []).map((exit) => ({
      label: "", leads_to: "", is_excluded: false, ...exit,
      id: exit.id || uuid(),
    })),
    facilities: Array.isArray(survey.facilities) ? survey.facilities : [],
    accessibility: {
      lift_working: null, level_boarding: null, platform_gap_note: "",
      ...(survey.accessibility || {}),
    },
    observation_context: survey.observation_context || "platform",
    evidence_level: survey.evidence_level || "direct_observation",
    gps_samples: Array.isArray(survey.gps_samples) ? survey.gps_samples : [],
    service_destination: survey.service_destination || "",
    service_platform_location: survey.service_platform_location || "",
    service_observation_period: survey.service_observation_period || state.session?.service_period || "unknown",
    train_arrivals: Array.isArray(survey.train_arrivals) ? survey.train_arrivals : [],
    identity_source: survey.identity_source || (survey.reference_station_name ? "route_reference" : "legacy"),
    identity_evidence_level: survey.identity_evidence_level || "reference_only",
    interchanges_checked: survey.interchanges_checked === true,
    exits_checked: survey.exits_checked === true,
    facilities_checked: survey.facilities_checked === true,
    photo_ids: Array.isArray(survey.photo_ids) ? survey.photo_ids : [],
  };
}

async function openSurveySession(session) {
  state.session = session;
  const surveys = await getRecordsBySession("station_surveys", session.id);
  state.survey = surveys
    .filter((survey) => !survey.is_deleted && !survey.is_complete)
    .sort((left, right) => String(right.timestamp).localeCompare(String(left.timestamp)))[0] || null;
  if (state.survey) state.survey = hydrateSurvey(state.survey);
  if (!state.survey) {
    state.survey = createSurveyDraft(session.id);
    try {
      await putRecord("station_surveys", state.survey);
      refreshGpsForRecord("station_surveys", state.survey.id);
    } catch (error) {
      reportError(error, "Survey draft creation");
      return;
    }
  }
  state.surveyOpenUiKeys = new Set(
    state.survey.interchanges.some((interchange) => interchange._walk_started_at)
      ? ["survey:interchanges"]
      : [],
  );
  showView("survey");
  renderSurveyForm({ preserveOpen: false });
  clearInterval(state.surveyTimer);
  state.surveyTimer = setInterval(updateWalkTimerDisplays, 1000);
  requestWakeLock();
}

function chipButton({ value, label = value, active, attrs = "" }) {
  return `<button class="chip ${active ? "active" : ""}" type="button" aria-pressed="${active ? "true" : "false"}" ${attrs} data-value="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
}

function rememberOpenSurveyUi() {
  const form = $("#survey-form");
  if (!form?.querySelector("[data-ui-key]")) return;
  state.surveyOpenUiKeys = new Set(
    $$('[data-ui-key][open]', form).map((element) => element.dataset.uiKey),
  );
}

function surveyOpenAttribute(key) {
  return state.surveyOpenUiKeys.has(key) ? " open" : "";
}

function surveyButtonFocusKey(button) {
  return Object.fromEntries(Object.entries(button.dataset));
}

function restoreSurveyButtonFocus(focusKey) {
  const form = $("#survey-form");
  if (!form || !focusKey) return;
  if (Object.hasOwn(focusKey, "addInterchange")) {
    $(`[data-interchange="${state.survey.interchanges.length - 1}"][data-key="to_route_id"]`, form)?.focus();
    return;
  }
  if (Object.hasOwn(focusKey, "addExit")) {
    $(`[data-exit="${state.survey.exits.length - 1}"][data-key="label"]`, form)?.focus();
    return;
  }
  if (Object.hasOwn(focusKey, "walkStart")) {
    $(`[data-walk-stop="${focusKey.walkStart}"]`, form)?.focus();
    return;
  }
  if (Object.hasOwn(focusKey, "walkStop")) {
    $(`[data-walk-start="${focusKey.walkStop}"]`, form)?.focus();
    return;
  }
  const candidate = $$("button", form).find((button) =>
    Object.entries(focusKey).every(([key, value]) => button.dataset[key] === value)
  );
  candidate?.focus();
}

function surveyHelpDisclosure(key, instanceId = "") {
  const help = SURVEY_HELP[key];
  if (!help) throw new Error(`Missing survey help for ${key}`);
  const uiKey = `help:${key}${instanceId ? `:${instanceId}` : ""}`;
  return `<details class="field-help" data-ui-key="${escapeHtml(uiKey)}"${surveyOpenAttribute(uiKey)}>
    <summary aria-label="Help for ${escapeHtml(help.title)}"><span aria-hidden="true">?</span></summary>
    <div class="help-panel">
      <div class="help-panel-head">
        <strong>${escapeHtml(help.title)}</strong>
        <button class="help-close" type="button" data-close-survey-help>Close</button>
      </div>
      <p>${escapeHtml(help.purpose)}</p>
      <p><b>Example:</b> ${escapeHtml(help.example)}</p>
    </div>
  </details>`;
}

function surveyQuestionField(key, labelMarkup, instanceId = "") {
  return `<div class="survey-question-field">${labelMarkup}${surveyHelpDisclosure(key, instanceId)}</div>`;
}

function surveyQuestionHeading(title, key, { action = "", instanceId = "" } = {}) {
  return `<div class="survey-question-heading">
    <h3>${escapeHtml(title)}</h3>
    ${surveyHelpDisclosure(key, instanceId)}
    ${action}
  </div>`;
}

function surveySectionSummary(title, status) {
  return `<summary class="survey-section-summary">
    <span class="survey-section-title" role="heading" aria-level="2">${escapeHtml(title)}</span>
    <small>${escapeHtml(status)}</small>
  </summary>`;
}

function renderSurveyForm({ preserveOpen = true } = {}) {
  const survey = state.survey;
  if (!survey) return;
  if (preserveOpen) rememberOpenSurveyUi();
  const currentRoute = routeForSession();
  const lineCodes = state.railReference?.routes?.map((route) => route.line_code) || [];
  const stationOptions = state.stations.map((station) => `<option value="${escapeHtml(station.canonicalName)}"></option>`).join("");
  const platformTypes = [
    ["null", "Not recorded"],
    ["elevated", "Elevated"], ["at_grade", "At grade"],
    ["underground", "Underground"], ["half_sunken", "Half-sunken"],
  ];
  const operationalStatuses = [
    ["operational", "Operational"], ["closed", "Closed"],
    ["passthrough_only", "Passthrough only"], ["unknown", "Unknown"],
  ];
  const activeWalkCount = survey.interchanges.filter((interchange) => interchange._walk_started_at).length;
  const triState = (field, value) => [
    ["true", "Yes"], ["false", "No"], ["null", "Unknown"],
  ].map(([candidate, label]) => chipButton({
    value: candidate,
    label,
    active: String(value) === candidate,
    attrs: `data-tristate="${escapeHtml(field)}"`,
  })).join("");

  $("#survey-form").innerHTML = `
    <details class="survey-section confidence-section" data-ui-key="survey:confidence"${surveyOpenAttribute("survey:confidence")}>
      ${surveySectionSummary("Observation confidence", `${OBSERVATION_CONTEXT_LABELS[survey.observation_context] || "Not sure"} · ${survey.evidence_level === "direct_observation" ? "Seen now" : survey.evidence_level === "reference_only" ? "Reference only" : "Not observed"} · ${survey.gps_samples.length} location samples`)}
      <div class="survey-section-body">
      <p class="quiet">Record where you were. Location is saved as a point plus its browser-reported 95% uncertainty radius; it is never treated as the station centre. The satellite/Wi-Fi/cell provider is not exposed.</p>
      ${surveyQuestionHeading("Capturing at", "observation_context")}
      <div class="chip-group">${Object.entries(OBSERVATION_CONTEXT_LABELS).map(([value, label]) => chipButton({
        value, label, active: survey.observation_context === value, attrs: 'data-survey-context',
      })).join("")}</div>
      ${surveyQuestionHeading("Evidence", "evidence_level")}
      <div class="chip-group">
        ${chipButton({ value: "direct_observation", label: "Seen now", active: survey.evidence_level === "direct_observation", attrs: "data-evidence-level" })}
        ${chipButton({ value: "reference_only", label: "Reference only", active: survey.evidence_level === "reference_only", attrs: "data-evidence-level" })}
        ${chipButton({ value: "not_observed", label: "Not observed", active: survey.evidence_level === "not_observed", attrs: "data-evidence-level" })}
      </div>
      ${surveyQuestionHeading(`Location samples (${survey.gps_samples.length})`, "gps_samples", {
        action: '<button class="small-button question-action" data-add-gps-sample type="button">+ Capture location</button>',
      })}
      <div class="gps-sample-list">${survey.gps_samples.length ? survey.gps_samples.map((sample) => {
        const quality = gpsQuality(sample);
        return `<div><strong>${escapeHtml(formatClock(sample.timestamp))}</strong><span class="event-badge gps-${escapeHtml(quality.level)}">${escapeHtml(quality.label)}</span><small>${escapeHtml(OBSERVATION_CONTEXT_LABELS[sample.observation_context] || sample.observation_context || "Unknown position")}</small></div>`;
      }).join("") : '<p class="quiet">No location sample yet. You can still complete the survey.</p>'}</div>
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:arrivals"${surveyOpenAttribute("survey:arrivals")}>
      ${surveySectionSummary("Observed train arrivals", `${survey.train_arrivals.filter((arrival) => !arrival.is_excluded).length} retained · ${survey.service_destination || "direction not set"}`)}
      <div class="survey-section-body">
      ${surveyQuestionHeading("Arrival samples", "train_arrivals", {
        action: '<button class="small-button question-action" data-add-train-arrival type="button">Train arrived now</button>',
      })}
      ${surveyQuestionField("service_destination", `<label>Train travelling towards
        <select data-survey-field="service_destination">${stationOptionMarkup(currentRoute, survey.service_destination, { placeholder: "Choose destination" })}</select>
      </label>`)}
      <div class="survey-grid two-columns">
        ${surveyQuestionField("service_platform_location", `<label>Platform / observation point<input data-survey-field="service_platform_location" value="${escapeHtml(survey.service_platform_location)}" placeholder="e.g. Platform 1 marker A"></label>`)}
        ${surveyQuestionField("service_observation_period", `<label>Current time band
          <select data-survey-field="service_observation_period">
            ${[["unknown", "Not sure"], ["peak", "Peak"], ["off_peak", "Off-peak"], ["late_night", "Late night"]].map(([value, label]) => `<option value="${value}" ${survey.service_observation_period === value ? "selected" : ""}>${label}</option>`).join("")}
          </select>
        </label>`)}
      </div>
      <div class="arrival-observations">${survey.train_arrivals.length ? survey.train_arrivals.map((arrival, index, all) => {
        const previous = all.slice(0, index).reverse().find((item) =>
          !item.is_excluded && item.destination_station === arrival.destination_station
        );
        const interval = previous && !arrival.is_excluded ? Math.round((Date.parse(arrival.timestamp) - Date.parse(previous.timestamp)) / 1000) : null;
        return `<div class="${arrival.is_excluded ? "excluded-observation" : ""}"><strong>${escapeHtml(formatClock(arrival.timestamp))}</strong><span>${escapeHtml(arrival.destination_station || "Direction not set")}${arrival.platform_location ? ` · ${escapeHtml(arrival.platform_location)}` : ""}</span>${interval !== null ? `<small>${escapeHtml(formatDuration(interval))} since comparable train</small>` : ""}<button class="small-button" type="button" data-toggle-train-arrival="${escapeHtml(arrival.id)}">${arrival.is_excluded ? "Restore" : "Exclude"}</button></div>`;
      }).join("") : '<p class="quiet">No train arrival observed in this survey.</p>'}</div>
      <p class="quiet">Each tap is one observed train, tagged with this session's service date, day type and time band. Repeat observations under comparable conditions before estimating frequency.</p>
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:identity"${surveyOpenAttribute("survey:identity")}>
      ${surveySectionSummary("Station identity", survey.station_name || "Required")}
      <div class="survey-section-body">
      <p class="quiet">Reference route: ${escapeHtml(currentRoute?.name || survey.route_name || "Legacy / unspecified route")}</p>
      ${surveyQuestionHeading("How was the name/code identified?", "identity_evidence_level")}
      <div class="chip-group identity-evidence">
        ${chipButton({ value: "direct_observation", label: "Name/code seen now", active: survey.identity_evidence_level === "direct_observation", attrs: "data-identity-evidence" })}
        ${chipButton({ value: "reference_only", label: "Reference label only", active: survey.identity_evidence_level === "reference_only", attrs: "data-identity-evidence" })}
      </div>
      <div class="survey-grid two-columns">
        ${surveyQuestionField("station_name", `<label>Station name
          <input data-survey-field="station_name" list="survey-stations" value="${escapeHtml(survey.station_name)}" placeholder="Required; free text allowed">
          <datalist id="survey-stations">${stationOptions}</datalist>
        </label>`)}
        ${surveyQuestionField("station_code", `<label>Station code
          <input data-survey-field="station_code" value="${escapeHtml(survey.station_code)}" placeholder="Optional">
        </label>`)}
      </div>
      ${surveyQuestionHeading("Lines", "line_codes")}
      <div class="chip-group">${[...new Set([...lineCodes, ...survey.line_codes])].map((line) => chipButton({
        value: line,
        active: survey.line_codes.includes(line),
        attrs: 'data-array-field="line_codes"',
      })).join("")}</div>
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:platform-status"${surveyOpenAttribute("survey:platform-status")}>
      ${surveySectionSummary("Platform and status", `${survey.platform_type === null ? "Not recorded" : platformTypes.find(([value]) => value === survey.platform_type)?.[1] || "Type not set"} · ${operationalStatuses.find(([value]) => value === survey.operational_status)?.[1] || "Status unknown"}`)}
      <div class="survey-section-body">
      ${surveyQuestionHeading("Platform type", "platform_type")}
      <div class="chip-group">${platformTypes.map(([value, label]) => chipButton({
        value,
        label,
        active: value === "null" ? survey.platform_type === null : survey.platform_type === value,
        attrs: 'data-enum-field="platform_type"',
      })).join("")}</div>
      ${surveyQuestionHeading("Operational status", "operational_status")}
      <div class="chip-group">${operationalStatuses.map(([value, label]) => chipButton({
        value, label, active: survey.operational_status === value, attrs: 'data-enum-field="operational_status"',
      })).join("")}</div>
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:interchanges"${surveyOpenAttribute("survey:interchanges")}>
      ${surveySectionSummary("Interchanges", `${survey.interchanges.filter((item) => !item.is_excluded).length} recorded · ${activeWalkCount ? `${activeWalkCount} walk running` : survey.interchanges_checked ? "Area checked" : "Not checked"}`)}
      <div class="survey-section-body">
      ${surveyQuestionHeading("Interchange area", "interchanges_checked", {
        action: '<button class="small-button question-action" data-add-interchange type="button">+ Add interchange</button>',
      })}
      <div class="chip-group check-state">${[["false", "Not checked"], ["true", "Area checked"]].map(([value, label]) => chipButton({ value, label, active: String(survey.interchanges_checked) === value, attrs: 'data-checked-field="interchanges_checked"' })).join("")}</div>
      ${survey.interchanges.length ? survey.interchanges.map((interchange, index) => `
        <div class="repeat-card ${interchange.is_excluded ? "excluded-observation" : ""}">
          <div class="repeat-head"><strong>Interchange ${index + 1}${interchange.is_excluded ? " · excluded" : ""}</strong><button class="small-button danger-text" type="button" data-remove-interchange="${index}">${interchange.is_excluded ? "Restore" : "Exclude"}</button></div>
          ${surveyQuestionField("interchange_to_route", `<label>To route
            <select data-interchange="${index}" data-key="to_route_id">
              <option value="">Choose route</option>${routeOptionMarkup(interchange.to_route_id || "")}
            </select>
          </label>`, interchange.id)}
          <div class="survey-grid two-columns">
            ${surveyQuestionField("interchange_from_location", `<label>From location <input data-interchange="${index}" data-key="from_location" value="${escapeHtml(interchange.from_location)}" placeholder="e.g. Platform 1"></label>`, interchange.id)}
            ${surveyQuestionField("interchange_to_location", `<label>To location <input data-interchange="${index}" data-key="to_location" value="${escapeHtml(interchange.to_location)}" placeholder="e.g. KJ concourse"></label>`, interchange.id)}
          </div>
          ${surveyQuestionHeading("Transfer type", "interchange_transfer_type", { instanceId: interchange.id })}
          <div class="chip-group">
            ${[["null", "Not recorded"], ["paid", "Inside paid area"], ["unpaid", "Exit and re-enter"]].map(([value, label]) => chipButton({
              value,
              label,
              active: value === "null" ? interchange.transfer_type === null : interchange.transfer_type === value,
              attrs: `data-interchange-type="${index}"`,
            })).join("")}
          </div>
          ${surveyQuestionHeading("Fully sheltered path", "interchange_covered", { instanceId: interchange.id })}
          <div class="chip-group">
            ${[["true", "Yes"], ["false", "No"], ["null", "Unknown"]].map(([value, label]) => chipButton({ value, label, active: String(interchange.covered) === value, attrs: `data-interchange-covered="${index}"` })).join("")}
          </div>
          <div class="survey-grid two-columns">
            ${surveyQuestionField("interchange_mobility_mode", `<label>Movement used
              <select data-interchange="${index}" data-key="mobility_mode">
                <option value="" ${!interchange.mobility_mode ? "selected" : ""}>Not recorded</option>
                ${[["walk", "Walk"], ["stairs", "Stairs"], ["escalator", "Escalator"], ["lift", "Lift"], ["mixed", "Mixed"]].map(([value, label]) => `<option value="${value}" ${interchange.mobility_mode === value ? "selected" : ""}>${label}</option>`).join("")}
              </select>
            </label>`, interchange.id)}
            ${surveyQuestionField("interchange_walk_condition", `<label>Conditions
              <select data-interchange="${index}" data-key="walk_condition">
                <option value="" ${!interchange.walk_condition ? "selected" : ""}>Not recorded</option>
                ${[["normal", "Normal"], ["crowded", "Crowded"], ["wet_slippery", "Wet / slippery path"], ["works", "Works / closure"], ["wayfinding_detour", "Wayfinding / detour"]].map(([value, label]) => `<option value="${value}" ${interchange.walk_condition === value ? "selected" : ""}>${label}</option>`).join("")}
              </select>
            </label>`, interchange.id)}
          </div>
          ${surveyQuestionHeading("Timed walk", "interchange_walk_timer", { instanceId: interchange.id })}
          <div class="timer-row">
            <button type="button" data-walk-start="${index}" ${interchange._walk_started_at ? "disabled" : ""}>Start walk</button>
            <button type="button" data-walk-stop="${index}" ${interchange._walk_started_at ? "" : "disabled"}>Stop</button>
            <span class="timer-display" data-walk-display="${index}">${formatDuration(interchange._walk_started_at ? (Date.now() - Date.parse(interchange._walk_started_at)) / 1000 : interchange.walk_seconds || 0)}</span>
          </div>
          <div class="walk-samples">${(interchange.walk_samples || []).map((sample) => `
            <div class="${sample.is_excluded ? "excluded-observation" : ""}">
              <span>${escapeHtml(formatClock(sample.started_at))} → ${escapeHtml(formatClock(sample.ended_at))}</span>
              <strong>${escapeHtml(formatDuration(sample.seconds))}</strong>
              <button class="small-button" type="button" data-toggle-walk-sample="${index}" data-sample-id="${escapeHtml(sample.id)}">${sample.is_excluded ? "Restore" : "Exclude"}</button>
            </div>`).join("")}</div>
          ${surveyQuestionField("interchange_path_description", `<label>Path taken <textarea data-interchange="${index}" data-key="path_description" rows="2" placeholder="Landmarks, exit, signs or alternative path">${escapeHtml(interchange.path_description)}</textarea></label>`, interchange.id)}
          ${surveyQuestionField("interchange_notes", `<label>Notes <textarea data-interchange="${index}" data-key="notes" rows="2">${escapeHtml(interchange.notes)}</textarea></label>`, interchange.id)}
          <p class="quiet">Walking time describes this path and these conditions. It is not calculated from location coordinates.</p>
        </div>
      `).join("") : '<p class="quiet">No interchange recorded.</p>'}
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:exits"${surveyOpenAttribute("survey:exits")}>
      ${surveySectionSummary("Exits", `${survey.exits.filter((item) => !item.is_excluded).length} recorded · ${survey.exits_checked ? "Area checked" : "Not checked"}`)}
      <div class="survey-section-body">
      ${surveyQuestionHeading("Exit area", "exits_checked", {
        action: '<button class="small-button question-action" data-add-exit type="button">+ Add exit</button>',
      })}
      <div class="chip-group check-state">${[["false", "Not checked"], ["true", "Area checked"]].map(([value, label]) => chipButton({ value, label, active: String(survey.exits_checked) === value, attrs: 'data-checked-field="exits_checked"' })).join("")}</div>
      ${survey.exits.length ? survey.exits.map((exit, index) => `
        <div class="inline-fields repeat-card ${exit.is_excluded ? "excluded-observation" : ""}">
          ${surveyQuestionField("exit_label", `<label>Label <input data-exit="${index}" data-key="label" value="${escapeHtml(exit.label)}" placeholder="A"></label>`, exit.id)}
          ${surveyQuestionField("exit_leads_to", `<label>Leads to <input data-exit="${index}" data-key="leads_to" value="${escapeHtml(exit.leads_to)}"></label>`, exit.id)}
          <button class="small-button danger-text" type="button" data-remove-exit="${index}">${exit.is_excluded ? "Restore" : "Exclude"}</button>
        </div>
      `).join("") : '<p class="quiet">No exits recorded.</p>'}
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:facilities"${surveyOpenAttribute("survey:facilities")}>
      ${surveySectionSummary("Facilities", `${survey.facilities.length} selected · ${survey.facilities_checked ? "Checklist completed" : "Not checked"}`)}
      <div class="survey-section-body">
      ${surveyQuestionHeading("Checklist coverage", "facilities_checked")}
      <div class="chip-group check-state">${[["false", "Not checked"], ["true", "Checklist completed"]].map(([value, label]) => chipButton({ value, label, active: String(survey.facilities_checked) === value, attrs: 'data-checked-field="facilities_checked"' })).join("")}</div>
      ${surveyQuestionHeading("Facilities observed", "facilities")}
      <div class="chip-group">${FACILITIES.map(([value, label]) => chipButton({
        value, label, active: survey.facilities.includes(value), attrs: 'data-array-field="facilities"',
      })).join("")}</div>
      ${surveyQuestionField("facility_condition_notes", `<label>Condition notes<textarea data-survey-field="facility_condition_notes" rows="3">${escapeHtml(survey.facility_condition_notes)}</textarea></label>`)}
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:accessibility"${surveyOpenAttribute("survey:accessibility")}>
      ${surveySectionSummary("Accessibility", `Lift ${survey.accessibility.lift_working === null ? "unknown" : survey.accessibility.lift_working ? "working" : "not working"} · Boarding ${survey.accessibility.level_boarding === null ? "unknown" : survey.accessibility.level_boarding ? "level" : "not level"}`)}
      <div class="survey-section-body">
      ${surveyQuestionHeading("Lift working", "lift_working")}
      <div class="chip-group">${triState("lift_working", survey.accessibility.lift_working)}</div>
      ${surveyQuestionHeading("Level boarding", "level_boarding")}
      <div class="chip-group">${triState("level_boarding", survey.accessibility.level_boarding)}</div>
      ${surveyQuestionField("platform_gap_note", `<label>Platform gap note<textarea data-accessibility-field="platform_gap_note" rows="2">${escapeHtml(survey.accessibility.platform_gap_note)}</textarea></label>`)}
      </div>
    </details>

    <details class="survey-section" data-ui-key="survey:other"${surveyOpenAttribute("survey:other")}>
      ${surveySectionSummary("Other observations", `${survey.photo_ids.length} photo${survey.photo_ids.length === 1 ? "" : "s"} · Optional`)}
      <div class="survey-section-body">
      <div class="survey-grid">
        ${surveyQuestionField("feeder_bus_routes", `<label>Feeder bus routes<input data-survey-field="feeder_bus_routes_text" value="${escapeHtml(survey.feeder_bus_routes.join(", "))}" placeholder="Comma-separated"></label>`)}
        ${surveyQuestionField("fare_gate_type", `<label>Fare gate type<input data-survey-field="fare_gate_type" value="${escapeHtml(survey.fare_gate_type)}"></label>`)}
        ${surveyQuestionField("first_last_train_note", `<label>First/last train note<textarea data-survey-field="first_last_train_note" rows="2">${escapeHtml(survey.first_last_train_note)}</textarea></label>`)}
      </div>
      <p class="quiet">${survey.photo_ids.length} station photo${survey.photo_ids.length === 1 ? "" : "s"} attached.</p>
      </div>
    </details>`;
  updateWalkTimerDisplays();
}

function updateWalkTimerDisplays() {
  if (!state.survey) return;
  for (const element of $$("[data-walk-display]")) {
    const interchange = state.survey.interchanges[Number(element.dataset.walkDisplay)];
    if (!interchange) continue;
    const seconds = interchange._walk_started_at
      ? (Date.now() - Date.parse(interchange._walk_started_at)) / 1000
      : interchange.walk_seconds || 0;
    element.textContent = formatDuration(seconds);
  }
}

function refreshLiveSurveySummaries() {
  const identityStatus = $('[data-ui-key="survey:identity"] > summary small', $("#survey-form"));
  if (identityStatus) identityStatus.textContent = state.survey.station_name || "Required";
  const arrivalStatus = $('[data-ui-key="survey:arrivals"] > summary small', $("#survey-form"));
  if (arrivalStatus) {
    const retained = state.survey.train_arrivals.filter((arrival) => !arrival.is_excluded).length;
    arrivalStatus.textContent = `${retained} retained · ${state.survey.service_destination || "direction not set"}`;
  }
}

async function addSurveyGpsSample() {
  if (!state.survey) return;
  const surveyId = state.survey.id;
  const sessionId = state.session?.id || state.survey.session_id;
  const observationContext = state.survey.observation_context;
  showToast("Requesting a fresh location sample…");
  const timestamp = nowIso();
  const position = await geoTracker.requestFreshFix();
  const sample = {
    id: uuid(),
    session_id: sessionId,
    timestamp,
    ...position,
    gps_observed_at: position.gps_status === "ok" ? geoTracker.lastFix?.captured_at || timestamp : null,
    observation_context: observationContext,
    evidence_level: "direct_observation",
    gps_reference_only: gpsQuality(position).referenceOnly,
  };
  const updated = await updateRecord("station_surveys", surveyId, (record) => ({
    ...record,
    gps_samples: [...(record.gps_samples || []), sample],
    updated_at: nowIso(),
  }));
  if (state.survey?.id === surveyId) {
    const localSurvey = state.survey;
    const gpsSamples = new Map();
    for (const item of [...(updated.gps_samples || []), ...(localSurvey.gps_samples || [])]) {
      gpsSamples.set(item.id || `${item.timestamp}:${item.gps_observed_at}`, item);
    }
    state.survey = hydrateSurvey({
      ...updated,
      ...localSurvey,
      gps_samples: [...gpsSamples.values()],
    });
    $("#survey-save-state").textContent = "Saved";
    $("#survey-save-state").className = "status-pill status-ok";
    renderSurveyForm();
    showToast(gpsQuality(sample).label + " saved as a separate sample.");
  } else {
    showToast("Location sample saved to the survey where it was requested.");
  }
}

function scheduleSurveySave() {
  if (!state.survey) return;
  $("#survey-save-state").textContent = "Saving…";
  $("#survey-save-state").className = "status-pill status-acquiring";
  clearTimeout(state.surveySaveTimer);
  state.surveySaveTimer = setTimeout(saveSurveyNow, 280);
}

async function saveSurveyNow() {
  if (!state.survey) return false;
  state.survey.updated_at = nowIso();
  const snapshot = structuredClone(state.survey);
  try {
    await updateRecord("station_surveys", snapshot.id, (current) => {
      const gpsSamples = new Map();
      for (const sample of [...(current.gps_samples || []), ...(snapshot.gps_samples || [])]) {
        gpsSamples.set(sample.id || `${sample.timestamp}:${sample.gps_observed_at}`, sample);
      }
      return {
        ...current,
        ...snapshot,
        gps_samples: [...gpsSamples.values()],
        photo_ids: [...new Set([...(current.photo_ids || []), ...(snapshot.photo_ids || [])])],
      };
    });
    $("#survey-save-state").textContent = "Saved";
    $("#survey-save-state").className = "status-pill status-ok";
    return true;
  } catch (error) {
    $("#survey-save-state").textContent = "Save failed";
    $("#survey-save-state").className = "status-pill status-error";
    reportError(error, "Survey autosave");
    return false;
  }
}

function handleSurveyFieldInput(target) {
  if (!state.survey) return;
  if (target.dataset.surveyField) {
    const field = target.dataset.surveyField;
    if (field === "feeder_bus_routes_text") {
      state.survey.feeder_bus_routes = target.value.split(",").map((value) => value.trim()).filter(Boolean);
    } else if (field === "station_name") {
      state.survey.station_name = target.value;
      state.survey.identity_source = target.value === state.survey.reference_station_name
        ? "route_reference"
        : "typed_observation";
      const station = stationsForRoute(routeForSession()).find((item) => item.canonicalName === target.value);
      state.survey.station_code = station?.code || "";
      const codeInput = $("[data-survey-field='station_code']");
      if (codeInput) codeInput.value = state.survey.station_code;
    } else {
      state.survey[field] = target.value;
    }
  } else if (target.dataset.accessibilityField) {
    state.survey.accessibility[target.dataset.accessibilityField] = target.value;
  } else if (target.dataset.interchange !== undefined) {
    const interchange = state.survey.interchanges[Number(target.dataset.interchange)];
    interchange[target.dataset.key] = target.value;
    if (target.dataset.key === "to_route_id") {
      interchange.to_line = routeById(target.value)?.line_code || "";
    }
  } else if (target.dataset.exit !== undefined) {
    state.survey.exits[Number(target.dataset.exit)][target.dataset.key] = target.value;
  } else {
    return;
  }
  refreshLiveSurveySummaries();
  scheduleSurveySave();
}

async function mutateSurveyFromButton(button) {
  if (!state.survey) return false;
  const focusKey = surveyButtonFocusKey(button);
  let rerender = true;
  if (button.dataset.arrayField) {
    const field = button.dataset.arrayField;
    const value = button.dataset.value;
    const values = state.survey[field];
    state.survey[field] = values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
  } else if (button.dataset.enumField) {
    state.survey[button.dataset.enumField] = button.dataset.value === "null" ? null : button.dataset.value;
  } else if (button.hasAttribute("data-survey-context")) {
    state.survey.observation_context = button.dataset.value;
  } else if (button.hasAttribute("data-evidence-level")) {
    state.survey.evidence_level = button.dataset.value;
  } else if (button.hasAttribute("data-identity-evidence")) {
    state.survey.identity_evidence_level = button.dataset.value;
  } else if (button.dataset.checkedField) {
    state.survey[button.dataset.checkedField] = button.dataset.value === "true";
  } else if (button.hasAttribute("data-add-train-arrival")) {
    state.survey.train_arrivals.push({
      id: uuid(),
      timestamp: nowIso(),
      route_id: state.survey.route_id,
      destination_station: state.survey.service_destination || null,
      service_date: state.session?.service_date || localDateValue(),
      day_type: state.session?.day_type || "unknown",
      service_period: state.survey.service_observation_period || "unknown",
      platform_location: state.survey.service_platform_location || null,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
      utc_offset_minutes: -new Date().getTimezoneOffset(),
      observation_context: state.survey.observation_context,
      evidence_level: "direct_observation",
      is_excluded: false,
    });
  } else if (button.dataset.toggleTrainArrival) {
    const arrival = state.survey.train_arrivals.find((item) => item.id === button.dataset.toggleTrainArrival);
    if (arrival) arrival.is_excluded = !arrival.is_excluded;
  } else if (button.dataset.tristate) {
    state.survey.accessibility[button.dataset.tristate] = button.dataset.value === "null" ? null : button.dataset.value === "true";
  } else if (button.hasAttribute("data-add-interchange")) {
    state.survey.interchanges.push({
      id: uuid(),
      to_line: "", to_route_id: "", transfer_type: null, walk_seconds: null, covered: null,
      from_location: "", to_location: "", mobility_mode: null,
      walk_condition: null, path_description: "", notes: "", walk_samples: [],
      _walk_started_at: null, is_excluded: false,
    });
  } else if (button.dataset.removeInterchange !== undefined) {
    const interchange = state.survey.interchanges[Number(button.dataset.removeInterchange)];
    interchange.is_excluded = !interchange.is_excluded;
  } else if (button.dataset.interchangeType !== undefined) {
    state.survey.interchanges[Number(button.dataset.interchangeType)].transfer_type = button.dataset.value === "null"
      ? null
      : button.dataset.value;
  } else if (button.dataset.interchangeCovered !== undefined) {
    state.survey.interchanges[Number(button.dataset.interchangeCovered)].covered = button.dataset.value === "null" ? null : button.dataset.value === "true";
  } else if (button.dataset.walkStart !== undefined) {
    state.survey.interchanges[Number(button.dataset.walkStart)]._walk_started_at = nowIso();
  } else if (button.dataset.walkStop !== undefined) {
    const interchange = state.survey.interchanges[Number(button.dataset.walkStop)];
    const endedAt = nowIso();
    interchange.walk_seconds = interchange._walk_started_at
      ? Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(interchange._walk_started_at)) / 1000))
      : interchange.walk_seconds;
    if (interchange._walk_started_at) {
      interchange.walk_samples = [...(interchange.walk_samples || []), {
        id: uuid(),
        started_at: interchange._walk_started_at,
        ended_at: endedAt,
        seconds: interchange.walk_seconds,
        from_location: interchange.from_location || null,
        to_location: interchange.to_location || null,
        mobility_mode: interchange.mobility_mode || null,
        walk_condition: interchange.walk_condition || null,
        path_description: interchange.path_description || null,
        observation_context: state.survey.observation_context,
        evidence_level: "direct_observation",
        is_excluded: false,
      }];
    }
    interchange._walk_started_at = null;
  } else if (button.dataset.toggleWalkSample !== undefined) {
    const interchange = state.survey.interchanges[Number(button.dataset.toggleWalkSample)];
    const sample = interchange.walk_samples?.find((item) => item.id === button.dataset.sampleId);
    if (sample) sample.is_excluded = !sample.is_excluded;
  } else if (button.hasAttribute("data-add-exit")) {
    state.survey.exits.push({ id: uuid(), label: "", leads_to: "", is_excluded: false });
  } else if (button.dataset.removeExit !== undefined) {
    const exit = state.survey.exits[Number(button.dataset.removeExit)];
    exit.is_excluded = !exit.is_excluded;
  } else {
    rerender = false;
  }
  if (rerender) {
    clearTimeout(state.surveySaveTimer);
    $("#survey-save-state").textContent = "Saving…";
    $("#survey-save-state").className = "status-pill status-acquiring";
    renderSurveyForm();
    restoreSurveyButtonFocus(focusKey);
    await saveSurveyNow();
  }
  return rerender;
}

async function completeCurrentSurvey({ another = false } = {}) {
  const activeWalkIndex = state.survey?.interchanges.findIndex((interchange) => interchange._walk_started_at) ?? -1;
  if (activeWalkIndex >= 0) {
    const interchangeSection = $('[data-ui-key="survey:interchanges"]', $("#survey-form"));
    if (interchangeSection) interchangeSection.open = true;
    $(`[data-walk-stop="${activeWalkIndex}"]`, $("#survey-form"))?.focus();
    showToast("Stop the running interchange walk before completing this survey.", { error: true });
    return;
  }
  if (!state.survey?.station_name.trim()) {
    showToast("Station name is required before completing the survey.", { error: true });
    const identitySection = $('[data-ui-key="survey:identity"]', $("#survey-form"));
    if (identitySection) identitySection.open = true;
    $("[data-survey-field='station_name']")?.focus();
    return;
  }
  clearTimeout(state.surveySaveTimer);
  state.survey.is_complete = true;
  state.survey.completed_at = nowIso();
  if (!await saveSurveyNow()) return;
  showToast("Station survey completed.");
  if (another) {
    await endCurrentSession();
    openSessionDialog("station");
  } else {
    await endCurrentSession();
  }
}

function clearPreviewUrls() {
  for (const url of state.previewUrls) URL.revokeObjectURL(url);
  state.previewUrls = [];
}

function previewSessions(data = state.previewData) {
  return (data?.sessions || [])
    .filter((session) => !session.is_deleted)
    .sort((left, right) => String(right.started_at).localeCompare(String(left.started_at)));
}

function sessionOptionLabel(session) {
  const mode = session.mode === "route" ? "Route" : session.mode === "station" ? "Station" : session.mode || "Session";
  return `${formatDateTime(session.started_at)} · ${mode} · ${session.line_code || session.route_name || "Mixed"}`;
}

function populateDataSessionControls(data) {
  const sessions = previewSessions(data);
  const previousPreview = $("#preview-session").value;
  const previousExport = $("#export-session").value;
  const options = sessions.map((session) =>
    `<option value="${escapeHtml(session.id)}">${escapeHtml(sessionOptionLabel(session))}</option>`
  ).join("");
  $("#preview-session").innerHTML = sessions.length
    ? `<option value="all">All sessions (${sessions.length})</option>${options}`
    : '<option value="all">No sessions yet</option>';
  $("#export-session").innerHTML = sessions.length ? options : '<option value="">No sessions yet</option>';
  if (["all", ...sessions.map((session) => session.id)].includes(previousPreview)) {
    $("#preview-session").value = previousPreview;
  }
  if (sessions.some((session) => session.id === previousExport)) {
    $("#export-session").value = previousExport;
  }
  $("#export-selected").disabled = sessions.length === 0;
}

function previewRecordLocation(record) {
  const quality = gpsQuality(record);
  const candidate = quality.candidate;
  if (!Number.isFinite(candidate?.lat) || !Number.isFinite(candidate?.long)) {
    return previewLocationBadge(record);
  }
  const observedAt = candidate.gps_observed_at || candidate.timestamp || record.timestamp;
  return `<details class="preview-location">
    <summary><span class="event-badge gps-${escapeHtml(quality.level)}">${escapeHtml(quality.label)}</span></summary>
    <dl>
      <div><dt>Coordinates</dt><dd>${escapeHtml(Number(candidate.lat).toFixed(6))}, ${escapeHtml(Number(candidate.long).toFixed(6))}</dd></div>
      <div><dt>Observed</dt><dd>${escapeHtml(formatDateTime(observedAt))}</dd></div>
      <div><dt>Status</dt><dd>${escapeHtml(candidate.gps_status || "unknown")}</dd></div>
      <div><dt>Context</dt><dd>${escapeHtml(OBSERVATION_CONTEXT_LABELS[candidate.observation_context] || candidate.observation_context || record.observation_context || "Not recorded")}</dd></div>
      <div><dt>Samples</dt><dd>${escapeHtml(quality.sampleCount)}</dd></div>
    </dl>
  </details>`;
}

function previewLocationBadge(record) {
  const quality = gpsQuality(record);
  return `<span class="event-badge gps-${escapeHtml(quality.level)}">${escapeHtml(quality.label)}</span>`;
}

function previewPhotoCard(photo) {
  let image = "";
  if (photo.blob instanceof Blob) {
    const url = URL.createObjectURL(photo.blob);
    state.previewUrls.push(url);
    image = `<img src="${escapeHtml(url)}" alt="Captured field photo" loading="lazy">`;
  }
  return `<article class="preview-photo">
    ${image}
    <div><strong>${escapeHtml(photo.linked_station_name || photo.station_name || "Field photo")}</strong>
    <span>${escapeHtml(formatDateTime(photo.timestamp || photo.created_at))}</span>
    ${previewRecordLocation(photo)}</div>
  </article>`;
}

function previewRouteEvents(points) {
  const active = [...points]
    .filter((point) => !point.is_deleted)
    .sort((left, right) => String(left.timestamp).localeCompare(String(right.timestamp)));
  if (!active.length) return '<p class="quiet">No route observations captured.</p>';
  return `<ol class="preview-record-list">${active.map((point) => {
    const details = [
      ROUTE_LABELS[point.event_type] || point.event_type || "Point",
      OBSERVATION_CONTEXT_LABELS[point.observation_context] || point.observation_context,
      point.anomaly_type,
      point.note || point.free_note,
    ].filter(Boolean).join(" · ");
    return `<li>
      <time>${escapeHtml(formatClock(point.timestamp))}</time>
      <div><strong>${escapeHtml(point.station_name || ROUTE_LABELS[point.event_type] || point.event_type || "Observation")}</strong>
      <span title="${escapeHtml(details)}">${escapeHtml(details)}</span></div>
      ${previewRecordLocation(point)}
    </li>`;
  }).join("")}</ol>`;
}

function previewSurveyCards(surveys) {
  const active = surveys
    .filter((survey) => !survey.is_deleted)
    .sort((left, right) => String(left.timestamp).localeCompare(String(right.timestamp)));
  if (!active.length) return '<p class="quiet">No station surveys captured.</p>';
  return active.map((survey) => {
    const retainedInterchanges = (survey.interchanges || []).filter((item) => !item.is_excluded);
    const retainedExits = (survey.exits || []).filter((item) => !item.is_excluded);
    const retainedArrivals = (survey.train_arrivals || []).filter((item) => !item.is_excluded);
    return `<details class="preview-survey">
      <summary><span><strong>${escapeHtml(survey.station_name || survey.reference_station_name || "Unfinished station survey")}</strong><small>${survey.is_complete ? "Complete" : "Draft"} · ${escapeHtml(formatDateTime(survey.timestamp))}</small></span>${previewLocationBadge(survey)}</summary>
      <dl class="preview-definition-grid">
        <div><dt>Station code</dt><dd>${escapeHtml(survey.station_code || "Not recorded")}</dd></div>
        <div><dt>Lines</dt><dd>${escapeHtml((survey.line_codes || []).join(", ") || "Not recorded")}</dd></div>
        <div><dt>Identity evidence</dt><dd>${escapeHtml(survey.identity_evidence_level || "Not recorded")}</dd></div>
        <div><dt>Observation evidence</dt><dd>${escapeHtml(survey.evidence_level || "Not recorded")} · ${escapeHtml(OBSERVATION_CONTEXT_LABELS[survey.observation_context] || survey.observation_context || "context unknown")}</dd></div>
        <div><dt>Platform</dt><dd>${escapeHtml(survey.platform_type || "Not recorded")}</dd></div>
        <div><dt>Operational status</dt><dd>${escapeHtml(survey.operational_status || "Unknown")}</dd></div>
        <div><dt>Train arrivals</dt><dd>${retainedArrivals.length} · towards ${escapeHtml(survey.service_destination || "not set")} · ${escapeHtml(survey.service_platform_location || "point not set")}</dd></div>
        <div><dt>Interchanges</dt><dd>${retainedInterchanges.length}${survey.interchanges_checked ? " · area checked" : " · not checked"}</dd></div>
        <div><dt>Exits</dt><dd>${retainedExits.length}${survey.exits_checked ? " · area checked" : " · not checked"}</dd></div>
        <div><dt>Facilities</dt><dd>${escapeHtml((survey.facilities || []).join(", ") || "None recorded")}${survey.facilities_checked ? " · checklist completed" : " · not checked"}</dd></div>
        <div><dt>Facility notes</dt><dd>${escapeHtml(survey.facility_condition_notes || "None")}</dd></div>
        <div><dt>Lift / boarding</dt><dd>${survey.accessibility?.lift_working === null || survey.accessibility?.lift_working === undefined ? "Lift unknown" : survey.accessibility.lift_working ? "Lift working" : "Lift not working"} · ${survey.accessibility?.level_boarding === null || survey.accessibility?.level_boarding === undefined ? "Boarding unknown" : survey.accessibility.level_boarding ? "Level boarding" : "Not level"}</dd></div>
        <div><dt>Platform gap</dt><dd>${escapeHtml(survey.accessibility?.platform_gap_note || "No note")}</dd></div>
        <div><dt>Feeder buses</dt><dd>${escapeHtml((survey.feeder_bus_routes || []).join(", ") || "None recorded")}</dd></div>
        <div><dt>Fare gates</dt><dd>${escapeHtml(survey.fare_gate_type || "Not recorded")}</dd></div>
        <div><dt>First / last train</dt><dd>${escapeHtml(survey.first_last_train_note || "No note")}</dd></div>
      </dl>
      <div class="preview-survey-location"><strong>Best reported location sample</strong>${previewRecordLocation(survey)}</div>
      ${retainedArrivals.length ? `<h4>Observed arrivals</h4><ul>${retainedArrivals.map((item) => `<li>${escapeHtml(formatClock(item.timestamp))} · ${escapeHtml(item.destination_station || "direction not set")}${item.platform_location ? ` · ${escapeHtml(item.platform_location)}` : ""}</li>`).join("")}</ul>` : ""}
      ${retainedInterchanges.length ? `<h4>Interchanges</h4><ul>${retainedInterchanges.map((item) => `<li>${escapeHtml(item.to_line || item.to_route_id || "Line not set")} · ${escapeHtml(item.transfer_type || "type not set")}${Number.isFinite(item.walk_seconds) ? ` · ${escapeHtml(formatDuration(item.walk_seconds))}` : ""}${item.covered === true ? " · covered" : item.covered === false ? " · open-air section" : ""}</li>`).join("")}</ul>` : ""}
      ${retainedExits.length ? `<h4>Exits</h4><ul>${retainedExits.map((item) => `<li>${escapeHtml(item.label || "Unlabelled exit")} → ${escapeHtml(item.leads_to || "destination not recorded")}</li>`).join("")}</ul>` : ""}
    </details>`;
  }).join("");
}

function renderPreviewSession(session, data, { open = false } = {}) {
  const recordsFor = (storeName) => (data[storeName] || []).filter((record) => record.session_id === session.id && !record.is_deleted);
  const routePoints = recordsFor("route_points");
  const surveys = recordsFor("station_surveys");
  const busPoints = recordsFor("bus_route_points");
  const photos = recordsFor("photos");
  const metrics = deriveRouteMetrics(routePoints);
  const capturedCount = routePoints.length + surveys.length + busPoints.length + photos.length;
  return `<details class="preview-session" ${open ? "open" : ""}>
    <summary><span><strong>${escapeHtml(session.mode === "route" ? "Route Collection" : "Station Survey")} · ${escapeHtml(session.route_name || session.line_code || "Mixed")}</strong><small>${session.ended_at ? "Completed" : "Unfinished"} · ${escapeHtml(formatDateTime(session.started_at))} · ${capturedCount} items</small></span></summary>
    <div class="preview-session-body">
      <dl class="preview-definition-grid">
        <div><dt>Journey</dt><dd>${escapeHtml(session.start_station || "Not set")} → ${escapeHtml(session.destination_station || session.direction || "Not set")}</dd></div>
        <div><dt>Operator</dt><dd>${escapeHtml(session.operator_name || "Not recorded")}</dd></div>
        <div><dt>Service context</dt><dd>${escapeHtml(session.day_type || "Unknown")} · ${escapeHtml(session.service_period || "Unknown")}</dd></div>
        <div><dt>Started / ended</dt><dd>${escapeHtml(formatDateTime(session.started_at))} / ${escapeHtml(session.ended_at ? formatDateTime(session.ended_at) : "Still unfinished")}</dd></div>
        <div><dt>Session note</dt><dd>${escapeHtml(session.free_note || "None")}</dd></div>
        ${routePoints.length ? `<div><dt>Derived route pairs</dt><dd>${metrics.hops.length} hops · ${metrics.dwells.length} dwells · ${metrics.transfer_walks.length} transfers</dd></div>` : ""}
        <div><dt>Session location</dt><dd>${previewRecordLocation(session)}</dd></div>
      </dl>
      ${routePoints.length || session.mode === "route" ? `<details class="preview-group"><summary>Route observations (${routePoints.length})</summary>${previewRouteEvents(routePoints)}</details>` : ""}
      ${surveys.length || session.mode === "station" ? `<details class="preview-group"><summary>Station surveys (${surveys.length})</summary>${previewSurveyCards(surveys)}</details>` : ""}
      ${busPoints.length ? `<details class="preview-group"><summary>Bus observations (${busPoints.length})</summary>${previewRouteEvents(busPoints)}</details>` : ""}
      ${photos.length ? `<details class="preview-group"><summary>Photos (${photos.length})</summary><div class="preview-photos">${photos.map(previewPhotoCard).join("")}</div></details>` : ""}
    </div>
  </details>`;
}

function renderPreview() {
  clearPreviewUrls();
  const data = state.previewData;
  const selected = $("#preview-session").value || "all";
  const sessions = previewSessions(data).filter((session) => selected === "all" || session.id === selected);
  const selectedId = selected === "all" ? null : selected;
  const quality = summarizeQuality(data, selectedId);
  $("#preview-summary").innerHTML = `
    <div class="quality-card"><strong>${sessions.length}</strong><span>sessions</span></div>
    <div class="quality-card"><strong>${quality.points_captured}</strong><span>captured items</span></div>
    <div class="quality-card"><strong>${quality.gps_percent}%</strong><span>with coordinates</span></div>
    <div class="quality-card"><strong>${quality.gps_reference_only_count}</strong><span>wide / unknown location</span></div>`;
  $("#preview-result-count").textContent = sessions.length
    ? `Showing ${sessions.length} session${sessions.length === 1 ? "" : "s"} directly from this device. Nothing was exported.`
    : "No captured sessions yet.";
  $("#preview-content").innerHTML = sessions.length
    ? sessions.map((session) => renderPreviewSession(session, data, { open: sessions.length === 1 })).join("")
    : '<div class="empty-state"><strong>No captured data yet.</strong><span>Start a Route Collection or Station Survey, then return here to preview it.</span></div>';
}

function setDataTab(tab) {
  state.dataTab = tab;
  for (const name of ["preview", "export"]) {
    const active = name === tab;
    const button = $(`#${name}-tab`);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    $(`#${name}-panel`).hidden = !active;
  }
  $("#app-subtitle").textContent = tab === "preview" ? "Review saved observations" : "Portable CSV and JSON";
}

async function renderDataView(tab = "preview") {
  if (state.view === "survey" && state.survey) await saveSurveyNow();
  showView("export");
  clearInterval(state.elapsedTimer);
  clearInterval(state.surveyTimer);
  clearTimeout(state.surveySaveTimer);
  state.previewData = await readAllData();
  populateDataSessionControls(state.previewData);
  setDataTab(tab);
  if (tab === "preview") renderPreview();
  else await updateQualitySummary();
}

async function renderExport() {
  await renderDataView("export");
}

async function updateQualitySummary() {
  const data = await readAllData();
  const sessionId = $("#export-session").value || null;
  const quality = summarizeQuality(data, sessionId);
  $("#quality-summary").innerHTML = `
    <div class="quality-card"><strong>${quality.points_captured}</strong><span>points captured</span></div>
    <div class="quality-card"><strong>${quality.gps_percent}%</strong><span>with coordinates</span></div>
    <div class="quality-card"><strong>${quality.gps_reference_only_count}</strong><span>wide / unknown location</span></div>
    <div class="quality-card"><strong>${quality.anomalies_count}</strong><span>anomalies</span></div>`;
}

function clearDownloadUrls() {
  for (const url of state.downloadUrls) URL.revokeObjectURL(url);
  state.downloadUrls = [];
}

function showDownloadFiles(files) {
  clearDownloadUrls();
  const links = files.map((file) => {
    const url = URL.createObjectURL(file);
    state.downloadUrls.push(url);
    return `<a href="${escapeHtml(url)}" download="${escapeHtml(file.name)}">${escapeHtml(file.name)}</a>`;
  });
  $("#download-links").innerHTML = links.join("");
  $("#download-panel").classList.remove("hidden");
  $("#download-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function runExport(sessionId = null) {
  try {
    if (state.view === "survey" && state.survey) await saveSurveyNow();
    const data = await readAllData();
    const payload = await buildExportPayload(data, { sessionId });
    const files = createExportFiles(payload);
    if (navigator.share && navigator.canShare?.({ files })) {
      try {
        await navigator.share({
          title: "Transit Field Data Collector export",
          text: sessionId ? "Transit field session export" : "All transit field data",
          files,
        });
        showToast("Export shared.");
        return;
      } catch (error) {
        if (error.name === "AbortError") {
          showToast("Share cancelled. Download files are ready below.");
        } else {
          console.warn("Web Share failed; using downloads", error);
        }
      }
    }
    showDownloadFiles(files);
  } catch (error) {
    reportError(error, "Export");
  }
}

async function importJsonFile(file) {
  const result = $("#import-result");
  result.textContent = "Checking export…";
  try {
    const payload = JSON.parse(await file.text());
    const restored = restoreExportPayload(payload);
    const counts = Object.values(restored).reduce((total, records) => total + records.length, 0);
    if (!window.confirm(`Merge ${counts} records into this device? Newer matching records win; append-only evidence is combined.`)) {
      result.textContent = "Restore cancelled.";
      return;
    }
    await importRecords(restored, { replace: false });
    await refreshRecentStationNames();
    result.textContent = `Restored ${counts} records successfully.`;
    await renderExport();
  } catch (error) {
    result.textContent = `Restore failed: ${error.message}`;
    reportError(error, "JSON restore");
  }
}

function bindStaticEvents() {
  $("#home-nav").addEventListener("click", async () => {
    if (state.view === "survey" && state.survey) await saveSurveyNow();
    await renderHome();
  });
  $("#start-route").addEventListener("click", () => openSessionDialog("route"));
  $("#start-station").addEventListener("click", () => openSessionDialog("station"));
  $("#open-export").addEventListener("click", () => renderDataView("preview"));
  $("#export-home").addEventListener("click", renderHome);
  $("#gps-indicator").addEventListener("click", () => {
    renderLocationIndicator();
    $("#location-dialog").showModal();
  });

  for (const tabName of ["preview", "export"]) {
    $(`#${tabName}-tab`).addEventListener("click", () => {
      setDataTab(tabName);
      if (tabName === "preview") renderPreview();
      else updateQualitySummary().catch((error) => reportError(error, "Quality summary"));
    });
  }
  $(".data-tabs").addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabName = event.key === "ArrowLeft" || event.key === "Home" ? "preview" : "export";
    $(`#${tabName}-tab`).click();
    $(`#${tabName}-tab`).focus();
    event.preventDefault();
  });

  $("#resume-list").addEventListener("click", (event) => {
    const removeButton = event.target.closest("[data-remove-session-id]");
    if (removeButton) {
      removeUnfinishedSession(removeButton.dataset.removeSessionId)
        .catch((error) => reportError(error, "Session removal"));
      return;
    }
    const resumeButton = event.target.closest("[data-resume-id]");
    if (resumeButton) resumeSession(resumeButton.dataset.resumeId).catch((error) => reportError(error, "Session resume"));
  });

  $("#session-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.submitter?.value === "cancel") return $("#session-dialog").close();
    startSessionFromForm();
  });
  $("#session-line").addEventListener("change", populateSessionStations);
  $("#session-start").addEventListener("change", chooseDefaultSessionDestination);

  $("#capture-station").addEventListener("click", () => captureStationArrival());
  $("#route-line-picker").addEventListener("change", handleRoutePickerChange);
  $("#route-start-picker").addEventListener("change", () => saveRouteHeader({
    startStation: $("#route-start-picker").value,
  }));
  $("#route-direction").addEventListener("change", saveRouteHeader);
  $("#expected-stations").addEventListener("click", (event) => {
    const button = event.target.closest("[data-capture-station-name]");
    if (button) captureStationArrival(button.dataset.captureStationName);
  });
  $(".capture-context").addEventListener("click", (event) => {
    const button = event.target.closest("[data-route-context]");
    if (!button) return;
    state.routeContext = button.dataset.routeContext;
    state.confirmedNearest = null;
    state.nearestDismissed = false;
    renderRoute();
  });
  $(".secondary-captures").addEventListener("click", (event) => {
    const button = event.target.closest("[data-event]");
    if (button) captureRouteEvent(button.dataset.event);
  });
  $(".crowding-control").addEventListener("click", (event) => {
    const button = event.target.closest("[data-crowding]");
    if (!button) return;
    state.crowding = state.crowding === button.dataset.crowding ? null : button.dataset.crowding;
    renderRoute();
  });
  $("#capture-anomaly").addEventListener("click", () => {
    $("#anomaly-note").value = "";
    $("#anomaly-dialog").showModal();
  });
  $("#anomaly-form").addEventListener("submit", (event) => {
    event.preventDefault();
    $("#anomaly-dialog").close();
  });
  $(".quick-picks").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-anomaly]");
    if (!button) return;
    await captureRouteEvent("anomaly", {
      anomaly_type: button.dataset.anomaly,
      note: $("#anomaly-note").value.trim() || null,
    });
    $("#anomaly-dialog").close();
  });
  $("#undo-route").addEventListener("click", undoLastRouteAction);
  $("#end-route").addEventListener("click", async () => {
    if (window.confirm("End this route session? All captured points are already saved.")) await endCurrentSession();
  });

  $("#nearest-confirm").addEventListener("click", () => {
    const name = $("#nearest-banner").dataset.stationName;
    state.confirmedNearest = state.stations.find((station) => station.canonicalName === name) || null;
    state.nearestDismissed = false;
    renderNearestSuggestion();
    if (state.confirmedNearest) showToast(`${name} will be suggested after your next STATION tap.`);
  });
  $("#nearest-dismiss").addEventListener("click", () => {
    state.nearestDismissed = true;
    renderNearestSuggestion();
  });

  $("#station-name-input").addEventListener("input", (event) => {
    state.selectedStationSuggestion = null;
    renderStationSuggestions(event.target.value);
  });
  $("#station-suggestions").addEventListener("click", (event) => {
    const button = event.target.closest("[data-station-value]");
    if (!button) return;
    const station = state.stations.find((item) => item.canonicalName === button.dataset.stationValue);
    state.selectedStationSuggestion = station || null;
    $("#station-name-input").value = button.dataset.stationValue;
    renderStationSuggestions(button.dataset.stationValue);
  });
  $("#station-name-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.submitter?.id === "name-later") {
      state.pendingStationId = null;
      $("#station-dialog").close();
      renderRoute();
    } else {
      const takePhoto = event.submitter?.id === "save-station-photo";
      const targetId = state.pendingStationId;
      if (takePhoto && !$("#station-name-input").value.trim()) {
        showToast("Enter a station name before taking its photo.", { error: true });
        return;
      }
      const capture = takePhoto ? openRoutePhotoPicker(targetId) : null;
      const savePromise = savePendingStationName();
      if (capture) capture.parentReady = savePromise;
    }
  });

  $("#route-log").addEventListener("click", (event) => {
    const button = event.target.closest("[data-edit-point]");
    if (!button) return;
    const point = state.routePoints.find((item) => item.id === button.dataset.editPoint);
    if (point?.event_type === "station_arrival" && !point.station_name) {
      openPendingStationDialog(point.id);
    } else {
      openEditDialog(button.dataset.editPoint);
    }
  });
  $("#edit-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.submitter?.value === "cancel") return $("#edit-dialog").close();
    saveEditedPoint();
  });
  $("#delete-entry").addEventListener("click", deleteEditedPoint);

  $("#capture-photo").addEventListener("click", () => openRoutePhotoPicker());
  $("#route-photo-input").addEventListener("change", async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    const capture = state.routePhotoCapture;
    if (file && capture) {
      const parentReady = capture.parentReady ? await capture.parentReady : true;
      const station = state.routePoints.find((point) =>
        point.id === capture.parentRecordId && !point.is_deleted
      );
      if (parentReady && station) await savePhoto(file, "route_points", station, capture);
    }
    state.routePhotoCapture = null;
  });

  $("#survey-form").addEventListener("input", (event) => handleSurveyFieldInput(event.target));
  $("#survey-form").addEventListener("change", (event) => handleSurveyFieldInput(event.target));
  $("#survey-form").addEventListener("toggle", (event) => {
    if (event.target.matches?.(".survey-section") && !event.target.open) {
      for (const hiddenHelp of $$(".field-help[open]", event.target)) hiddenHelp.open = false;
      return;
    }
    const disclosure = event.target.closest?.(".field-help");
    if (!disclosure?.open) return;
    for (const other of $$(".field-help[open]", $("#survey-form"))) {
      if (other !== disclosure) other.open = false;
    }
  }, true);
  $("#survey-form").addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const disclosure = $(".field-help[open]", $("#survey-form"));
    if (!disclosure) return;
    disclosure.open = false;
    disclosure.querySelector("summary")?.focus();
    event.preventDefault();
  });
  $("#survey-form").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-close-survey-help")) {
      const disclosure = button.closest(".field-help");
      disclosure.open = false;
      disclosure.querySelector("summary")?.focus();
      return;
    }
    if (button.hasAttribute("data-add-gps-sample")) {
      addSurveyGpsSample().catch((error) => reportError(error, "Location sample capture"));
      return;
    }
    mutateSurveyFromButton(button).catch((error) => reportError(error, "Survey observation save"));
  });
  $("#survey-photo").addEventListener("click", () => {
    const timestamp = nowIso();
    state.surveyPhotoCapture = {
      timestamp,
      position: geoTracker.snapshot(timestamp),
      gpsObservedAt: geoTracker.lastFix?.captured_at || null,
      observationContext: state.survey?.observation_context || null,
    };
    $("#survey-photo-input").click();
  });
  $("#survey-photo-input").addEventListener("change", async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file && state.survey) await savePhoto(file, "station_surveys", state.survey, state.surveyPhotoCapture);
    state.surveyPhotoCapture = null;
  });
  $("#complete-survey").addEventListener("click", () => completeCurrentSurvey());
  $("#complete-another").addEventListener("click", () => completeCurrentSurvey({ another: true }));
  $("#end-survey").addEventListener("click", async () => {
    if (!await saveSurveyNow()) return;
    if (window.confirm("End this station session? Any incomplete checklist will be preserved in the export.")) await endCurrentSession();
  });

  $("#preview-session").addEventListener("change", renderPreview);
  $("#export-session").addEventListener("change", updateQualitySummary);
  $("#export-selected").addEventListener("click", () => runExport($("#export-session").value || null));
  $("#export-all").addEventListener("click", () => runExport(null));
  $("#import-json").addEventListener("change", async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) await importJsonFile(file);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (state.view === "route" || state.view === "survey")) {
      geoTracker.start();
      requestWakeLock();
    }
  });
  window.addEventListener("beforeunload", () => {
    clearDownloadUrls();
    clearPreviewUrls();
  });
}

init().catch((error) => reportError(error, "App startup"));
