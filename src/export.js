import { STORE_NAMES } from "./db.js";

export const EXPORT_FORMAT = "transit-field-data-collector-export";
export const EXPORT_SCHEMA_VERSION = 2;

function asTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function sortCaptureRecords(records) {
  return [...records].sort((left, right) => {
    const leftTime = asTime(left.timestamp) ?? Number.MAX_SAFE_INTEGER;
    const rightTime = asTime(right.timestamp) ?? Number.MAX_SAFE_INTEGER;
    return leftTime - rightTime || String(left.id).localeCompare(String(right.id));
  });
}

function sameCaptureContext(start, end) {
  for (const [left, right] of [
    [start.route_id || start.line_code, end.route_id || end.line_code],
    [start.destination_station, end.destination_station],
    [start.station_name || start.reference_station_name, end.station_name || end.reference_station_name],
  ]) {
    if (left && right && left !== right) return false;
  }
  return true;
}

function pairEvents(records, startType, endType, { matchContext = false } = {}) {
  const pairs = [];
  let openEvent = null;

  for (const event of records) {
    if (event.event_type === startType && !openEvent) {
      openEvent = event;
      continue;
    }
    if (event.event_type !== endType || !openEvent) continue;
    if (matchContext && !sameCaptureContext(openEvent, event)) continue;

    const startedAt = asTime(openEvent.timestamp);
    const endedAt = asTime(event.timestamp);
    if (startedAt !== null && endedAt !== null && endedAt >= startedAt) {
      pairs.push({
        start_id: openEvent.id,
        end_id: event.id,
        started_at: openEvent.timestamp,
        ended_at: event.timestamp,
        start_ms: startedAt,
        end_ms: endedAt,
        seconds: Math.round((endedAt - startedAt) / 1000),
        station_name: event.station_name || openEvent.station_name || null,
      });
    }
    openEvent = null;
  }

  return pairs;
}

function overlapDuration(intervals, rangeStart, rangeEnd) {
  const overlaps = intervals
    .map((interval) => [
      Math.max(rangeStart, interval.start_ms),
      Math.min(rangeEnd, interval.end_ms),
    ])
    .filter(([start, end]) => end > start)
    .sort((left, right) => left[0] - right[0]);

  if (!overlaps.length) return 0;
  let total = 0;
  let [currentStart, currentEnd] = overlaps[0];

  for (const [start, end] of overlaps.slice(1)) {
    if (start <= currentEnd) {
      currentEnd = Math.max(currentEnd, end);
    } else {
      total += currentEnd - currentStart;
      currentStart = start;
      currentEnd = end;
    }
  }
  return total + currentEnd - currentStart;
}

function publicPair(pair) {
  const { start_ms, end_ms, ...result } = pair;
  return result;
}

function unclosedInterval(records, startType, endType, endMs) {
  let openEvent = null;
  for (const event of records) {
    if (event.event_type === startType && !openEvent) {
      openEvent = event;
    } else if (event.event_type === endType && openEvent) {
      openEvent = null;
    }
  }
  const startedAt = asTime(openEvent?.timestamp);
  if (startedAt === null || endMs === null || endMs <= startedAt) return null;
  return { start_ms: startedAt, end_ms: endMs };
}

export function deriveRouteMetrics(routePoints) {
  const records = sortCaptureRecords(routePoints.filter((record) => !record.is_deleted));
  const pauses = pairEvents(records, "pause", "resume");
  const transfers = pairEvents(records, "transfer_walk_start", "transfer_walk_end");
  const dwells = pairEvents(records, "doors_open", "doors_closed", { matchContext: true });
  const finalRecordMs = records.reduce((latest, record) => {
    const time = asTime(record.timestamp);
    return time === null ? latest : Math.max(latest ?? time, time);
  }, null);
  const excludedIntervals = [...pauses, ...transfers];
  for (const interval of [
    unclosedInterval(records, "pause", "resume", finalRecordMs),
    unclosedInterval(records, "transfer_walk_start", "transfer_walk_end", finalRecordMs),
  ]) {
    if (interval) excludedIntervals.push(interval);
  }
  const arrivals = records.filter((record) => record.event_type === "station_arrival");
  const hops = [];

  for (let index = 1; index < arrivals.length; index += 1) {
    const previous = arrivals[index - 1];
    const current = arrivals[index];
    const previousRoute = previous.route_id || previous.line_code;
    const currentRoute = current.route_id || current.line_code;
    if (previousRoute && currentRoute && previousRoute !== currentRoute) continue;
    if (
      previous.destination_station
      && current.destination_station
      && previous.destination_station !== current.destination_station
    ) continue;
    const startedAt = asTime(previous.timestamp);
    const endedAt = asTime(current.timestamp);
    if (startedAt === null || endedAt === null || endedAt < startedAt) continue;

    const excludedMs = overlapDuration(excludedIntervals, startedAt, endedAt);
    hops.push({
      from_id: previous.id,
      to_id: current.id,
      from_station: previous.station_name || null,
      to_station: current.station_name || null,
      started_at: previous.timestamp,
      ended_at: current.timestamp,
      hop_seconds: Math.max(0, Math.round((endedAt - startedAt - excludedMs) / 1000)),
      excluded_seconds: Math.round(excludedMs / 1000),
    });
  }

  const gpsDropoutZones = [];
  let zone = [];
  const flushZone = () => {
    if (!zone.length) return;
    gpsDropoutZones.push({
      start_id: zone[0].id,
      end_id: zone.at(-1).id,
      started_at: zone[0].timestamp,
      ended_at: zone.at(-1).timestamp,
      point_count: zone.length,
      statuses: [...new Set(zone.map((record) => record.gps_status || "unknown"))],
    });
    zone = [];
  };

  for (const record of records) {
    if (record.gps_status !== "ok") zone.push(record);
    else flushZone();
  }
  flushZone();

  return {
    hops,
    dwells: dwells.map(publicPair),
    transfer_walks: transfers.map(publicPair),
    pauses: pauses.map(publicPair),
    gps_dropout_zones: gpsDropoutZones,
  };
}

export function summarizeQuality(data, sessionId = null) {
  const captureStores = ["route_points", "station_surveys", "photos", "bus_route_points"];
  const points = captureStores.flatMap((storeName) =>
    (data[storeName] || []).filter(
      (record) => !record.is_deleted && (!sessionId || record.session_id === sessionId),
    ),
  );
  const statusCounts = {};
  const gpsEvidence = points.flatMap((point) =>
    Array.isArray(point.gps_samples) && point.gps_samples.length ? point.gps_samples : [point]
  );
  for (const point of gpsEvidence) {
    const status = point.gps_status || "unknown";
    statusCounts[status] = (statusCounts[status] || 0) + 1;
  }
  const withGps = gpsEvidence.filter(
    (point) => Number.isFinite(point.lat) && Number.isFinite(point.long),
  ).length;
  const referenceOnlyGps = gpsEvidence.filter((point) => {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.long)) return false;
    if (point.gps_reference_only === true) return true;
    if (point.gps_status && point.gps_status !== "ok") return true;
    return !Number.isFinite(point.gps_accuracy_m) || point.gps_accuracy_m > 50;
  }).length;
  const anomalies = (data.route_points || []).filter(
    (record) =>
      !record.is_deleted &&
      record.event_type === "anomaly" &&
      (!sessionId || record.session_id === sessionId),
  ).length;

  return {
    points_captured: points.length,
    gps_samples: gpsEvidence.length,
    points_with_gps: withGps,
    gps_percent: gpsEvidence.length ? Math.round((withGps / gpsEvidence.length) * 1000) / 10 : 0,
    gps_reference_only_count: referenceOnlyGps,
    gps_status_counts: statusCounts,
    anomalies_count: anomalies,
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

async function serializeValue(value) {
  if (value instanceof Blob) {
    return {
      __type: "Blob",
      mime_type: value.type || "application/octet-stream",
      size: value.size,
      name: value.name || null,
      last_modified: value.lastModified || null,
      base64: arrayBufferToBase64(await value.arrayBuffer()),
    };
  }
  if (Array.isArray(value)) return Promise.all(value.map(serializeValue));
  if (value && typeof value === "object") {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, item]) => [key, await serializeValue(item)]),
    );
    return Object.fromEntries(entries);
  }
  return value;
}

function base64ToBlob(value) {
  const binary = atob(value.base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: value.mime_type });
}

function restoreValue(value) {
  if (value && typeof value === "object" && value.__type === "Blob") {
    const blob = base64ToBlob(value);
    if (value.name && typeof File !== "undefined") {
      return new File([blob], value.name, {
        type: value.mime_type,
        lastModified: value.last_modified || Date.now(),
      });
    }
    return blob;
  }
  if (Array.isArray(value)) return value.map(restoreValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restoreValue(item)]));
  }
  return value;
}

function selectScope(data, sessionId) {
  if (!sessionId) {
    return Object.fromEntries(STORE_NAMES.map((storeName) => [storeName, data[storeName] || []]));
  }
  return Object.fromEntries(
    STORE_NAMES.map((storeName) => [
      storeName,
      (data[storeName] || []).filter((record) =>
        storeName === "sessions" ? record.id === sessionId : record.session_id === sessionId,
      ),
    ]),
  );
}

export async function buildExportPayload(data, { sessionId = null, now = new Date() } = {}) {
  const selected = selectScope(data, sessionId);
  const serialized = await serializeValue(selected);
  const sessions = selected.sessions || [];

  return {
    format: EXPORT_FORMAT,
    schema_version: EXPORT_SCHEMA_VERSION,
    exported_at: now.toISOString(),
    scope: sessionId ? { type: "session", session_id: sessionId } : { type: "all" },
    quality_summary: summarizeQuality(selected, sessionId),
    derived_metrics: Object.fromEntries(
      sessions.map((session) => [
        session.id,
        deriveRouteMetrics(
          (selected.route_points || []).filter((record) => record.session_id === session.id),
        ),
      ]),
    ),
    data: serialized,
  };
}

export function restoreExportPayload(payload) {
  if (!payload || payload.format !== EXPORT_FORMAT) {
    throw new Error("This is not a Transit Field Data Collector export.");
  }
  if (payload.schema_version > EXPORT_SCHEMA_VERSION) {
    throw new Error(`Export schema ${payload.schema_version} is newer than this app supports.`);
  }
  const data = restoreValue(payload.data || {});
  for (const storeName of STORE_NAMES) {
    if (!Array.isArray(data[storeName])) data[storeName] = [];
  }
  return data;
}

function csvScalar(value, key) {
  if (value === null || value === undefined) return "";
  if (value instanceof Blob) {
    return JSON.stringify({
      binary: "included_in_combined_json",
      mime_type: value.type || "application/octet-stream",
      size: value.size,
      name: value.name || null,
    });
  }
  if (typeof value === "object") {
    if (value.__type === "Blob") {
      return JSON.stringify({
        binary: "included_in_combined_json",
        mime_type: value.mime_type,
        size: value.size,
        name: value.name,
      });
    }
    return JSON.stringify(value);
  }
  const text = String(value);
  if (!key.endsWith("_at") && /^[=+\-@]/.test(text)) return `'${text}`;
  return text;
}

function csvCell(value) {
  const text = String(value).replaceAll('"', '""');
  return `"${text}"`;
}

export function recordsToCSV(records) {
  if (!records.length) return "id\r\n";
  const headers = [...new Set(records.flatMap((record) => Object.keys(record)))];
  if (headers.includes("id")) {
    headers.splice(headers.indexOf("id"), 1);
    headers.unshift("id");
  }
  const lines = [headers.map(csvCell).join(",")];
  for (const record of records) {
    lines.push(headers.map((key) => csvCell(csvScalar(record[key], key))).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function createExportFiles(payload) {
  const stamp = payload.exported_at.slice(0, 19).replaceAll(":", "-");
  const scope = payload.scope.type === "session" ? `session-${payload.scope.session_id}` : "all-data";
  const files = STORE_NAMES.map((storeName) =>
    new File(["\ufeff", recordsToCSV(payload.data[storeName] || [])], `${scope}-${storeName}-${stamp}.csv`, {
      type: "text/csv;charset=utf-8",
    }),
  );
  files.push(
    new File([JSON.stringify(payload, null, 2)], `${scope}-${stamp}.json`, {
      type: "application/json",
    }),
  );
  return files;
}
