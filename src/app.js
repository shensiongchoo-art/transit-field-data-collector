import {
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
import { createGeolocationTracker } from "./geolocation.js";
import {
  buildExportPayload,
  createExportFiles,
  deriveRouteMetrics,
  restoreExportPayload,
  summarizeQuality,
} from "./export.js";
import {
  loadStationDataset,
  nearestStation,
  searchStations,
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
const LINE_CODES = Object.freeze(["PY", "KG", "SA", "KTM", "KJ", "AG", "SP", "MR", "OTHER"]);

const state = {
  view: "home",
  session: null,
  routePoints: [],
  survey: null,
  stations: [],
  stationDatasetMeta: null,
  recentStationNames: [],
  pendingStationId: null,
  selectedStationSuggestion: null,
  confirmedNearest: null,
  nearestDismissed: false,
  crowding: null,
  lastActionId: null,
  elapsedTimer: null,
  surveyTimer: null,
  surveySaveTimer: null,
  routePhotoCapture: null,
  surveyPhotoCapture: null,
  downloadUrls: [],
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

function baseCaptureRecord(sessionId, timestamp = nowIso()) {
  const position = geoTracker.snapshot(timestamp);
  return {
    id: uuid(),
    session_id: sessionId,
    ...position,
    gps_observed_at: geoTracker.lastFix?.captured_at || null,
    created_at: timestamp,
    updated_at: timestamp,
    is_deleted: false,
    deleted_at: null,
  };
}

function showView(name) {
  state.view = name;
  for (const section of $$(".view")) section.classList.add("hidden");
  $(`#${name}-view`)?.classList.remove("hidden");
  const subtitles = {
    home: "Offline field recorder",
    route: state.session ? `${state.session.line_code} · ${state.session.direction || "Route session"}` : "Route session",
    survey: state.session ? `${state.session.line_code} · Station checklist` : "Station checklist",
    export: "Portable CSV and JSON",
  };
  $("#app-subtitle").textContent = subtitles[name] || "Offline field recorder";
  window.scrollTo({ top: 0, behavior: "auto" });
  $("#app").focus({ preventScroll: true });
}

const geoTracker = createGeolocationTracker({
  onChange({ status, message }) {
    const indicator = $("#gps-indicator");
    indicator.textContent = status === "ok" ? "GPS ✓" : message.replace("GPS ", "GPS ");
    indicator.title = message;
    indicator.className = `status-pill status-${status}`;
    if (state.view === "route") renderNearestSuggestion();
  },
});

async function refreshGpsForRecord(storeName, id) {
  const fresh = await geoTracker.requestFreshFix();
  try {
    await updateRecord(storeName, id, (record) => {
      const hasExistingFix = Number.isFinite(record.lat) && Number.isFinite(record.long);
      const useFresh = fresh.gps_status === "ok";
      return {
        ...record,
        lat: useFresh ? fresh.lat : record.lat,
        long: useFresh ? fresh.long : record.long,
        gps_accuracy_m: useFresh ? fresh.gps_accuracy_m : record.gps_accuracy_m,
        gps_status: useFresh ? "ok" : (hasExistingFix ? record.gps_status : fresh.gps_status),
        gps_observed_at: useFresh ? geoTracker.lastFix?.captured_at || nowIso() : record.gps_observed_at,
        updated_at: nowIso(),
      };
    });
    if (storeName === "route_points" && state.session) {
      state.routePoints = await getRecordsBySession("route_points", state.session.id);
      if (state.view === "route") renderRoute();
    }
    if (storeName === "station_surveys" && state.survey?.id === id) {
      state.survey = await getRecord("station_surveys", id);
    }
  } catch (error) {
    console.warn("Late GPS update could not be saved", error);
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
    const dataset = await loadStationDataset();
    state.stations = dataset.stations;
    state.stationDatasetMeta = dataset.meta;
  } catch (error) {
    reportError(error, "Station reference loading");
  }

  geoTracker.start();
  registerServiceWorker();
  requestDurableStorage();
  await refreshRecentStationNames();
  await renderHome();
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
  clearInterval(state.elapsedTimer);
  clearInterval(state.surveyTimer);
  const openSessions = await getOpenSessions();
  const resumeSection = $("#resume-section");
  const resumeList = $("#resume-list");
  resumeSection.classList.toggle("hidden", openSessions.length === 0);
  resumeList.innerHTML = openSessions.map((session) => `
    <div class="resume-item">
      <div>
        <strong>${escapeHtml(session.mode === "route" ? "Route Collection" : "Station Survey")} · ${escapeHtml(session.line_code || "Mixed")}</strong>
        <span>${escapeHtml(formatDateTime(session.started_at))}${session.direction ? ` · ${escapeHtml(session.direction)}` : ""}</span>
      </div>
      <button type="button" data-resume-id="${escapeHtml(session.id)}">Resume</button>
    </div>
  `).join("");
}

function openSessionDialog(mode) {
  $("#session-form").reset();
  $("#session-mode").value = mode;
  $("#session-dialog-title").textContent = mode === "route" ? "Start route collection" : "Start station survey";
  $("#session-direction").closest("label").classList.toggle("hidden", mode !== "route");
  $("#session-dialog").showModal();
}

async function startSessionFromForm() {
  const timestamp = nowIso();
  const session = {
    id: uuid(),
    started_at: timestamp,
    ended_at: null,
    timestamp,
    ...geoTracker.snapshot(timestamp),
    gps_observed_at: geoTracker.lastFix?.captured_at || null,
    mode: $("#session-mode").value,
    line_code: $("#session-line").value,
    direction: $("#session-direction").value.trim(),
    weather_note: $("#session-weather").value.trim(),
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
  state.lastActionId = null;
  state.confirmedNearest = null;
  state.nearestDismissed = false;
  state.crowding = [...state.routePoints]
    .filter((point) => !point.is_deleted && point.event_type === "station_arrival")
    .sort((left, right) => String(right.timestamp).localeCompare(String(left.timestamp)))[0]?.crowding || null;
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

function routeIsPaused() {
  const pauseEvents = activeRoutePoints()
    .filter((point) => point.event_type === "pause" || point.event_type === "resume")
    .sort((left, right) => String(left.timestamp).localeCompare(String(right.timestamp)));
  return pauseEvents.at(-1)?.event_type === "pause";
}

function renderRoute() {
  if (document.activeElement !== $("#route-line-picker")) {
    $("#route-line-picker").value = state.session?.line_code || "OTHER";
  }
  if (document.activeElement !== $("#route-direction")) {
    $("#route-direction").value = state.session?.direction || "";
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
      : point.note || (point.station_name && point.event_type !== "station_arrival" ? point.station_name : "");
    const gpsGood = point.gps_status === "ok";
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
            <span class="event-badge ${gpsGood ? "" : "gps-bad"}">${escapeHtml(point.gps_status || "GPS ?")}</span>
          </span>
        </button>
      </li>`;
  }).join("");

  $("#pause-resume").textContent = routeIsPaused() ? "Resume" : "Pause";
  $("#pause-resume").dataset.event = routeIsPaused() ? "resume" : "pause";
  $("#undo-route").disabled = !state.lastActionId;
  for (const button of $$("[data-crowding]")) {
    button.classList.toggle("active", button.dataset.crowding === state.crowding);
  }
  $("#capture-photo").disabled = !latestStationPoint();
  renderNearestSuggestion();
}

function renderNearestSuggestion() {
  const banner = $("#nearest-banner");
  const fix = geoTracker.lastFix;
  const nearest = fix ? nearestStation(state.stations, fix.lat, fix.long) : null;
  if (!nearest || nearest.distanceMeters > 1500 || state.confirmedNearest || state.nearestDismissed) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  banner.dataset.stationName = nearest.station.canonicalName;
  $("#nearest-text").textContent = `You appear to be at ${nearest.station.canonicalName} (${Math.round(nearest.distanceMeters)} m).`;
}

async function captureRouteEvent(eventType, extras = {}) {
  if (!state.session) return null;
  const timestamp = nowIso();
  const recentStation = latestStationPoint();
  const record = {
    ...baseCaptureRecord(state.session.id, timestamp),
    event_type: eventType,
    station_name: eventType === "station_arrival" ? null : recentStation?.station_name || null,
    station_code: null,
    line_code: state.session.line_code,
    anomaly_type: null,
    crowding: eventType === "station_arrival" ? state.crowding : null,
    note: null,
    photo_ids: [],
    ...extras,
  };

  try {
    await putRecord("route_points", record);
    state.routePoints.push(record);
    state.lastActionId = record.id;
    renderRoute();
    refreshGpsForRecord("route_points", record.id);
    return record;
  } catch (error) {
    reportError(error, "Event capture");
    return null;
  }
}

async function captureStationArrival() {
  const record = await captureRouteEvent("station_arrival");
  if (!record) return;
  state.pendingStationId = record.id;
  state.selectedStationSuggestion = null;
  const input = $("#station-name-input");
  input.value = state.confirmedNearest?.canonicalName || "";
  if (state.confirmedNearest) state.selectedStationSuggestion = state.confirmedNearest;
  renderStationSuggestions(input.value);
  $("#station-dialog").showModal();
  input.focus();
}

async function saveRouteHeader() {
  if (!state.session) return;
  const lineCode = $("#route-line-picker").value;
  const direction = $("#route-direction").value.trim();
  try {
    state.session = await updateRecord("sessions", state.session.id, (session) => ({
      ...session,
      line_code: lineCode,
      direction,
      updated_at: nowIso(),
    }));
    $("#app-subtitle").textContent = `${lineCode} · ${direction || "Route session"}`;
  } catch (error) {
    reportError(error, "Route header update");
  }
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
    return;
  }
  const suggestion = state.selectedStationSuggestion?.canonicalName === name
    ? state.selectedStationSuggestion
    : null;
  const code = suggestion?.codes?.[state.session.line_code] || suggestion?.code || null;
  try {
    await updateRecord("route_points", state.pendingStationId, (record) => ({
      ...record,
      station_name: name,
      station_code: code,
      updated_at: nowIso(),
    }));
    state.routePoints = await getRecordsBySession("route_points", state.session.id);
    state.recentStationNames = [name, ...state.recentStationNames.filter((item) => item !== name)].slice(0, 20);
    state.pendingStationId = null;
    state.confirmedNearest = null;
    $("#station-dialog").close();
    renderRoute();
  } catch (error) {
    reportError(error, "Station name save");
  }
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
  $("#edit-note").value = point.note || "";
  $("#edit-station-name").closest("label").classList.toggle("hidden", point.event_type !== "station_arrival");
  $("#edit-dialog").showModal();
}

async function saveEditedPoint() {
  const id = $("#edit-id").value;
  try {
    await updateRecord("route_points", id, (record) => ({
      ...record,
      station_name: record.event_type === "station_arrival" ? $("#edit-station-name").value.trim() || null : record.station_name,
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

async function savePhoto(file, parentStoreName, parentRecord, captureContext = null) {
  const timestamp = captureContext?.timestamp || nowIso();
  const position = captureContext?.position || geoTracker.snapshot(timestamp);
  const photo = {
    id: uuid(),
    session_id: state.session.id,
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
      state.survey = parent;
      renderSurveyForm();
    }
    showToast("Photo saved. Reading embedded GPS…");
    const exif = await extractExifGps(file);
    await updateRecord("photos", photo.id, (record) => ({ ...record, ...exif, updated_at: nowIso() }));
    refreshGpsForRecord("photos", photo.id);
    showToast(`Photo saved${exif.exif_gps_status === "ok" ? " with EXIF GPS" : ""}.`);
  } catch (error) {
    reportError(error, "Photo save");
  }
}

function createSurveyDraft(sessionId) {
  const timestamp = nowIso();
  return {
    ...baseCaptureRecord(sessionId, timestamp),
    station_name: "",
    station_code: "",
    line_codes: state.session?.line_code && state.session.line_code !== "OTHER" ? [state.session.line_code] : [],
    platform_type: null,
    operational_status: "unknown",
    interchanges: [],
    exits: [],
    facilities: [],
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

async function openSurveySession(session) {
  state.session = session;
  const surveys = await getRecordsBySession("station_surveys", session.id);
  state.survey = surveys
    .filter((survey) => !survey.is_deleted && !survey.is_complete)
    .sort((left, right) => String(right.timestamp).localeCompare(String(left.timestamp)))[0] || null;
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
  showView("survey");
  renderSurveyForm();
  clearInterval(state.surveyTimer);
  state.surveyTimer = setInterval(updateWalkTimerDisplays, 1000);
  requestWakeLock();
}

function chipButton({ value, label = value, active, attrs = "" }) {
  return `<button class="chip ${active ? "active" : ""}" type="button" ${attrs} data-value="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
}

function renderSurveyForm() {
  const survey = state.survey;
  if (!survey) return;
  const stationOptions = state.stations.map((station) => `<option value="${escapeHtml(station.canonicalName)}"></option>`).join("");
  const platformTypes = [
    ["elevated", "Elevated"], ["at_grade", "At grade"],
    ["underground", "Underground"], ["half_sunken", "Half-sunken"],
  ];
  const operationalStatuses = [
    ["operational", "Operational"], ["closed", "Closed"],
    ["passthrough_only", "Passthrough only"], ["unknown", "Unknown"],
  ];
  const triState = (field, value) => [
    ["true", "Yes"], ["false", "No"], ["null", "Unknown"],
  ].map(([candidate, label]) => chipButton({
    value: candidate,
    label,
    active: String(value) === candidate,
    attrs: `data-tristate="${escapeHtml(field)}"`,
  })).join("");

  $("#survey-form").innerHTML = `
    <section class="survey-section">
      <h2>Station identity</h2>
      <div class="survey-grid two-columns">
        <label>Station name
          <input data-survey-field="station_name" list="survey-stations" value="${escapeHtml(survey.station_name)}" placeholder="Required; free text allowed">
          <datalist id="survey-stations">${stationOptions}</datalist>
        </label>
        <label>Station code
          <input data-survey-field="station_code" value="${escapeHtml(survey.station_code)}" placeholder="Optional">
        </label>
      </div>
      <h3>Lines</h3>
      <div class="chip-group">${LINE_CODES.map((line) => chipButton({
        value: line,
        active: survey.line_codes.includes(line),
        attrs: 'data-array-field="line_codes"',
      })).join("")}</div>
    </section>

    <section class="survey-section">
      <h2>Platform and status</h2>
      <h3>Platform type</h3>
      <div class="chip-group">${platformTypes.map(([value, label]) => chipButton({
        value, label, active: survey.platform_type === value, attrs: 'data-enum-field="platform_type"',
      })).join("")}</div>
      <h3>Operational status</h3>
      <div class="chip-group">${operationalStatuses.map(([value, label]) => chipButton({
        value, label, active: survey.operational_status === value, attrs: 'data-enum-field="operational_status"',
      })).join("")}</div>
    </section>

    <section class="survey-section">
      <div class="repeat-head"><h2>Interchanges</h2><button class="small-button" data-add-interchange type="button">+ Add</button></div>
      ${survey.interchanges.length ? survey.interchanges.map((interchange, index) => `
        <div class="repeat-card">
          <div class="repeat-head"><strong>Interchange ${index + 1}</strong><button class="small-button danger-text" type="button" data-remove-interchange="${index}">Remove</button></div>
          <label>To line <input data-interchange="${index}" data-key="to_line" value="${escapeHtml(interchange.to_line)}" placeholder="e.g. KJ"></label>
          <h3>Transfer type</h3>
          <div class="chip-group">
            ${["paid", "unpaid"].map((value) => chipButton({ value, active: interchange.transfer_type === value, attrs: `data-interchange-type="${index}"` })).join("")}
          </div>
          <h3>Covered route</h3>
          <div class="chip-group">
            ${[["true", "Yes"], ["false", "No"], ["null", "Unknown"]].map(([value, label]) => chipButton({ value, label, active: String(interchange.covered) === value, attrs: `data-interchange-covered="${index}"` })).join("")}
          </div>
          <div class="timer-row">
            <button type="button" data-walk-start="${index}" ${interchange._walk_started_at ? "disabled" : ""}>Start walk</button>
            <button type="button" data-walk-stop="${index}" ${interchange._walk_started_at ? "" : "disabled"}>Stop</button>
            <span class="timer-display" data-walk-display="${index}">${formatDuration(interchange._walk_started_at ? (Date.now() - Date.parse(interchange._walk_started_at)) / 1000 : interchange.walk_seconds || 0)}</span>
          </div>
          <label>Notes <textarea data-interchange="${index}" data-key="notes" rows="2">${escapeHtml(interchange.notes)}</textarea></label>
        </div>
      `).join("") : '<p class="quiet">No interchange recorded.</p>'}
    </section>

    <section class="survey-section">
      <div class="repeat-head"><h2>Exits</h2><button class="small-button" data-add-exit type="button">+ Add</button></div>
      ${survey.exits.length ? survey.exits.map((exit, index) => `
        <div class="inline-fields repeat-card">
          <label>Label <input data-exit="${index}" data-key="label" value="${escapeHtml(exit.label)}" placeholder="A"></label>
          <label>Leads to <input data-exit="${index}" data-key="leads_to" value="${escapeHtml(exit.leads_to)}"></label>
          <button class="small-button danger-text" type="button" data-remove-exit="${index}">Remove</button>
        </div>
      `).join("") : '<p class="quiet">No exits recorded.</p>'}
    </section>

    <section class="survey-section">
      <h2>Facilities</h2>
      <div class="chip-group">${FACILITIES.map(([value, label]) => chipButton({
        value, label, active: survey.facilities.includes(value), attrs: 'data-array-field="facilities"',
      })).join("")}</div>
      <label>Condition notes<textarea data-survey-field="facility_condition_notes" rows="3">${escapeHtml(survey.facility_condition_notes)}</textarea></label>
    </section>

    <section class="survey-section">
      <h2>Accessibility</h2>
      <h3>Lift working</h3><div class="chip-group">${triState("lift_working", survey.accessibility.lift_working)}</div>
      <h3>Level boarding</h3><div class="chip-group">${triState("level_boarding", survey.accessibility.level_boarding)}</div>
      <label>Platform gap note<textarea data-accessibility-field="platform_gap_note" rows="2">${escapeHtml(survey.accessibility.platform_gap_note)}</textarea></label>
    </section>

    <section class="survey-section">
      <h2>Other observations</h2>
      <div class="survey-grid">
        <label>Feeder bus routes<input data-survey-field="feeder_bus_routes_text" value="${escapeHtml(survey.feeder_bus_routes.join(", "))}" placeholder="Comma-separated"></label>
        <label>Fare gate type<input data-survey-field="fare_gate_type" value="${escapeHtml(survey.fare_gate_type)}"></label>
        <label>First/last train note<textarea data-survey-field="first_last_train_note" rows="2">${escapeHtml(survey.first_last_train_note)}</textarea></label>
      </div>
      <p class="quiet">${survey.photo_ids.length} station photo${survey.photo_ids.length === 1 ? "" : "s"} attached.</p>
    </section>`;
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
  try {
    await putRecord("station_surveys", state.survey);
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
    } else {
      state.survey[field] = target.value;
    }
  } else if (target.dataset.accessibilityField) {
    state.survey.accessibility[target.dataset.accessibilityField] = target.value;
  } else if (target.dataset.interchange !== undefined) {
    state.survey.interchanges[Number(target.dataset.interchange)][target.dataset.key] = target.value;
  } else if (target.dataset.exit !== undefined) {
    state.survey.exits[Number(target.dataset.exit)][target.dataset.key] = target.value;
  } else {
    return;
  }
  scheduleSurveySave();
}

function mutateSurveyFromButton(button) {
  if (!state.survey) return false;
  let rerender = true;
  if (button.dataset.arrayField) {
    const field = button.dataset.arrayField;
    const value = button.dataset.value;
    const values = state.survey[field];
    state.survey[field] = values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
  } else if (button.dataset.enumField) {
    state.survey[button.dataset.enumField] = button.dataset.value;
  } else if (button.dataset.tristate) {
    state.survey.accessibility[button.dataset.tristate] = button.dataset.value === "null" ? null : button.dataset.value === "true";
  } else if (button.hasAttribute("data-add-interchange")) {
    state.survey.interchanges.push({ to_line: "", transfer_type: "paid", walk_seconds: null, covered: null, notes: "", _walk_started_at: null });
  } else if (button.dataset.removeInterchange !== undefined) {
    state.survey.interchanges.splice(Number(button.dataset.removeInterchange), 1);
  } else if (button.dataset.interchangeType !== undefined) {
    state.survey.interchanges[Number(button.dataset.interchangeType)].transfer_type = button.dataset.value;
  } else if (button.dataset.interchangeCovered !== undefined) {
    state.survey.interchanges[Number(button.dataset.interchangeCovered)].covered = button.dataset.value === "null" ? null : button.dataset.value === "true";
  } else if (button.dataset.walkStart !== undefined) {
    state.survey.interchanges[Number(button.dataset.walkStart)]._walk_started_at = nowIso();
  } else if (button.dataset.walkStop !== undefined) {
    const interchange = state.survey.interchanges[Number(button.dataset.walkStop)];
    interchange.walk_seconds = interchange._walk_started_at
      ? Math.max(0, Math.round((Date.now() - Date.parse(interchange._walk_started_at)) / 1000))
      : interchange.walk_seconds;
    interchange._walk_started_at = null;
  } else if (button.hasAttribute("data-add-exit")) {
    state.survey.exits.push({ label: "", leads_to: "" });
  } else if (button.dataset.removeExit !== undefined) {
    state.survey.exits.splice(Number(button.dataset.removeExit), 1);
  } else {
    rerender = false;
  }
  if (rerender) {
    scheduleSurveySave();
    renderSurveyForm();
  }
  return rerender;
}

async function completeCurrentSurvey({ another = false } = {}) {
  if (!state.survey?.station_name.trim()) {
    showToast("Station name is required before completing the survey.", { error: true });
    $("[data-survey-field='station_name']")?.focus();
    return;
  }
  clearTimeout(state.surveySaveTimer);
  state.survey.is_complete = true;
  state.survey.completed_at = nowIso();
  if (!await saveSurveyNow()) return;
  showToast("Station survey completed.");
  if (another) {
    state.survey = createSurveyDraft(state.session.id);
    await putRecord("station_surveys", state.survey);
    refreshGpsForRecord("station_surveys", state.survey.id);
    renderSurveyForm();
  } else {
    await endCurrentSession();
  }
}

async function renderExport() {
  showView("export");
  clearInterval(state.elapsedTimer);
  const data = await readAllData();
  const sessions = (data.sessions || [])
    .filter((session) => !session.is_deleted)
    .sort((left, right) => String(right.started_at).localeCompare(String(left.started_at)));
  const select = $("#export-session");
  select.innerHTML = sessions.length
    ? sessions.map((session) => `<option value="${escapeHtml(session.id)}">${escapeHtml(formatDateTime(session.started_at))} · ${escapeHtml(session.mode)} · ${escapeHtml(session.line_code || "Mixed")}</option>`).join("")
    : '<option value="">No sessions yet</option>';
  $("#export-selected").disabled = sessions.length === 0;
  await updateQualitySummary();
}

async function updateQualitySummary() {
  const data = await readAllData();
  const sessionId = $("#export-session").value || null;
  const quality = summarizeQuality(data, sessionId);
  $("#quality-summary").innerHTML = `
    <div class="quality-card"><strong>${quality.points_captured}</strong><span>points captured</span></div>
    <div class="quality-card"><strong>${quality.gps_percent}%</strong><span>with GPS</span></div>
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
    if (!window.confirm(`Merge ${counts} records into this device? Matching IDs will be updated.`)) {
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
  $("#open-export").addEventListener("click", renderExport);
  $("#export-home").addEventListener("click", renderHome);

  $("#resume-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-resume-id]");
    if (button) resumeSession(button.dataset.resumeId).catch((error) => reportError(error, "Session resume"));
  });

  $("#session-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.submitter?.value === "cancel") return $("#session-dialog").close();
    startSessionFromForm();
  });

  $("#capture-station").addEventListener("click", captureStationArrival);
  $("#route-line-picker").addEventListener("change", saveRouteHeader);
  $("#route-direction").addEventListener("change", saveRouteHeader);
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
      savePendingStationName();
    }
  });

  $("#route-log").addEventListener("click", (event) => {
    const button = event.target.closest("[data-edit-point]");
    if (button) openEditDialog(button.dataset.editPoint);
  });
  $("#edit-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.submitter?.value === "cancel") return $("#edit-dialog").close();
    saveEditedPoint();
  });
  $("#delete-entry").addEventListener("click", deleteEditedPoint);

  $("#capture-photo").addEventListener("click", () => {
    if (!latestStationPoint()) return showToast("Capture a station before attaching a photo.", { error: true });
    const timestamp = nowIso();
    state.routePhotoCapture = {
      timestamp,
      position: geoTracker.snapshot(timestamp),
      gpsObservedAt: geoTracker.lastFix?.captured_at || null,
    };
    $("#route-photo-input").click();
  });
  $("#route-photo-input").addEventListener("change", async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) {
      const station = latestStationPoint();
      if (station) await savePhoto(file, "route_points", station, state.routePhotoCapture);
    }
    state.routePhotoCapture = null;
  });

  $("#survey-form").addEventListener("input", (event) => handleSurveyFieldInput(event.target));
  $("#survey-form").addEventListener("change", (event) => handleSurveyFieldInput(event.target));
  $("#survey-form").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) mutateSurveyFromButton(button);
  });
  $("#survey-photo").addEventListener("click", () => {
    const timestamp = nowIso();
    state.surveyPhotoCapture = {
      timestamp,
      position: geoTracker.snapshot(timestamp),
      gpsObservedAt: geoTracker.lastFix?.captured_at || null,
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
  window.addEventListener("beforeunload", clearDownloadUrls);
}

init().catch((error) => reportError(error, "App startup"));
