const DB_NAME = "transit-field-data-collector";
const DB_VERSION = 1;

export const ROUTE_EVENT_TYPES = Object.freeze([
  "station_arrival",
  "doors_open",
  "doors_closed",
  "departed",
  "transfer_walk_start",
  "transfer_walk_end",
  "pause",
  "resume",
  "anomaly",
  "note",
]);

export const BUS_EVENT_TYPES = Object.freeze([
  "stop_arrival",
  "doors_open",
  "doors_closed",
  "departed",
  "transfer_walk_start",
  "transfer_walk_end",
  "pause",
  "resume",
  "anomaly",
  "note",
]);

export const ANOMALY_TYPES = Object.freeze([
  "skipped_station",
  "station_closed",
  "signal_lost",
  "gps_lost",
  "service_disruption",
  "other",
]);

export const CROWDING_VALUES = Object.freeze(["empty", "ok", "packed"]);

export const STORE_NAMES = Object.freeze([
  "sessions",
  "route_points",
  "station_surveys",
  "photos",
  "bus_route_points",
]);

const STORE_INDEXES = Object.freeze({
  sessions: [
    ["by_started_at", "started_at"],
    ["by_ended_at", "ended_at"],
    ["by_mode", "mode"],
  ],
  route_points: [
    ["by_session_id", "session_id"],
    ["by_timestamp", "timestamp"],
    ["by_station_name", "station_name"],
  ],
  station_surveys: [
    ["by_session_id", "session_id"],
    ["by_timestamp", "timestamp"],
    ["by_station_name", "station_name"],
  ],
  photos: [
    ["by_session_id", "session_id"],
    ["by_timestamp", "timestamp"],
    ["by_linked_station_name", "linked_station_name"],
  ],
  bus_route_points: [
    ["by_session_id", "session_id"],
    ["by_timestamp", "timestamp"],
    ["by_stop_name", "stop_name"],
  ],
});

const MIGRATIONS = Object.freeze([
  {
    version: 1,
    upgrade(db, transaction) {
      for (const storeName of STORE_NAMES) {
        const store = db.objectStoreNames.contains(storeName)
          ? transaction.objectStore(storeName)
          : db.createObjectStore(storeName, { keyPath: "id" });

        for (const [indexName, keyPath] of STORE_INDEXES[storeName]) {
          if (!store.indexNames.contains(indexName)) {
            store.createIndex(indexName, keyPath, { unique: false });
          }
        }
      }
    },
  },
]);

let databasePromise;

function requestAsPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionAsPromise(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
  });
}

function assertStoreName(storeName) {
  if (!STORE_NAMES.includes(storeName)) {
    throw new Error(`Unknown object store: ${storeName}`);
  }
}

export function openTransitDB() {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;
      for (const migration of MIGRATIONS) {
        if (migration.version > event.oldVersion && migration.version <= DB_VERSION) {
          migration.upgrade(db, transaction);
        }
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        databasePromise = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      databasePromise = undefined;
      reject(request.error);
    };
    request.onblocked = () => {
      console.warn("Transit Collector database upgrade is blocked by another tab.");
    };
  });

  return databasePromise;
}

export async function putRecord(storeName, record) {
  assertStoreName(storeName);
  const db = await openTransitDB();
  const transaction = db.transaction(storeName, "readwrite");
  const request = transaction.objectStore(storeName).put(structuredClone(record));
  const result = await requestAsPromise(request);
  await transactionAsPromise(transaction);
  return result;
}

export async function putRecords(storeName, records) {
  assertStoreName(storeName);
  if (!records.length) return;
  const db = await openTransitDB();
  const transaction = db.transaction(storeName, "readwrite");
  const store = transaction.objectStore(storeName);
  for (const record of records) store.put(structuredClone(record));
  await transactionAsPromise(transaction);
}

export async function getRecord(storeName, id) {
  assertStoreName(storeName);
  const db = await openTransitDB();
  const transaction = db.transaction(storeName, "readonly");
  return requestAsPromise(transaction.objectStore(storeName).get(id));
}

export async function getAllRecords(storeName) {
  assertStoreName(storeName);
  const db = await openTransitDB();
  const transaction = db.transaction(storeName, "readonly");
  return requestAsPromise(transaction.objectStore(storeName).getAll());
}

export async function getRecordsBySession(storeName, sessionId) {
  assertStoreName(storeName);
  if (storeName === "sessions") {
    const session = await getRecord("sessions", sessionId);
    return session ? [session] : [];
  }
  const db = await openTransitDB();
  const transaction = db.transaction(storeName, "readonly");
  const index = transaction.objectStore(storeName).index("by_session_id");
  return requestAsPromise(index.getAll(IDBKeyRange.only(sessionId)));
}

export async function updateRecord(storeName, id, updater) {
  assertStoreName(storeName);
  const db = await openTransitDB();
  const transaction = db.transaction(storeName, "readwrite");
  const store = transaction.objectStore(storeName);
  const current = await requestAsPromise(store.get(id));
  if (!current) throw new Error(`${storeName} record not found: ${id}`);
  const next = updater(structuredClone(current));
  if (!next || typeof next !== "object" || typeof next.then === "function") {
    transaction.abort();
    throw new TypeError("Record updater must return an object synchronously");
  }
  await requestAsPromise(store.put(structuredClone(next)));
  await transactionAsPromise(transaction);
  return next;
}

export async function softDeleteRecord(storeName, id, timestamp = new Date().toISOString()) {
  return updateRecord(storeName, id, (record) => ({
    ...record,
    is_deleted: true,
    deleted_at: timestamp,
    updated_at: timestamp,
  }));
}

export async function putPhotoWithLink(photo, parentStoreName, parentId) {
  if (!["route_points", "station_surveys"].includes(parentStoreName)) {
    throw new Error(`Photos cannot be linked to ${parentStoreName}`);
  }
  const db = await openTransitDB();
  const transaction = db.transaction(["photos", parentStoreName], "readwrite");
  const parentStore = transaction.objectStore(parentStoreName);
  const parentRequest = parentStore.get(parentId);

  const parent = await requestAsPromise(parentRequest);
  if (!parent || parent.is_deleted) {
    transaction.abort();
    throw new Error("The linked record no longer exists.");
  }

  const updatedParent = {
    ...parent,
    photo_ids: [...new Set([...(parent.photo_ids || []), photo.id])],
    updated_at: new Date().toISOString(),
  };
  transaction.objectStore("photos").put(structuredClone(photo));
  parentStore.put(structuredClone(updatedParent));
  await transactionAsPromise(transaction);
  return updatedParent;
}

export async function getOpenSessions() {
  const sessions = await getAllRecords("sessions");
  return sessions
    .filter((session) => !session.ended_at && !session.is_deleted)
    .sort((left, right) => right.started_at.localeCompare(left.started_at));
}

export async function deleteUnfinishedSession(sessionId) {
  const db = await openTransitDB();
  const transaction = db.transaction(STORE_NAMES, "readwrite");
  const sessionStore = transaction.objectStore("sessions");

  try {
    const session = await requestAsPromise(sessionStore.get(sessionId));
    if (!session) throw new Error("Unfinished session not found.");
    if (session.is_deleted) throw new Error("This session has already been removed.");
    if (session.ended_at) throw new Error("Completed sessions cannot be removed from the unfinished list.");

    const childStores = STORE_NAMES.filter((storeName) => storeName !== "sessions");
    const childrenByStore = Object.fromEntries(await Promise.all(
      childStores.map(async (storeName) => [
        storeName,
        await requestAsPromise(
          transaction.objectStore(storeName).index("by_session_id").getAll(IDBKeyRange.only(sessionId)),
        ),
      ]),
    ));

    sessionStore.delete(sessionId);
    for (const storeName of childStores) {
      const store = transaction.objectStore(storeName);
      for (const record of childrenByStore[storeName]) store.delete(record.id);
    }

    await transactionAsPromise(transaction);
    const deletedCounts = Object.fromEntries(
      childStores.map((storeName) => [storeName, childrenByStore[storeName].length]),
    );
    return {
      session_id: sessionId,
      deleted_counts: deletedCounts,
      total_records: 1 + Object.values(deletedCounts).reduce((total, count) => total + count, 0),
    };
  } catch (error) {
    if (!transaction.error) transaction.abort();
    throw error;
  }
}

export async function readAllData() {
  const entries = await Promise.all(
    STORE_NAMES.map(async (storeName) => [storeName, await getAllRecords(storeName)]),
  );
  return Object.fromEntries(entries);
}

function recordTime(record) {
  for (const field of ["updated_at", "deleted_at", "completed_at", "created_at", "timestamp", "started_at"]) {
    const time = Date.parse(record?.[field]);
    if (Number.isFinite(time)) return time;
  }
  return null;
}

function evidenceKey(value, field) {
  if (value?.id !== undefined && value?.id !== null) return `id:${value.id}`;
  if (field === "gps_samples") {
    return JSON.stringify([
      value?.timestamp,
      value?.gps_observed_at,
      value?.lat,
      value?.long,
      value?.gps_accuracy_m,
      value?.gps_status,
    ]);
  }
  if (field === "walk_samples") {
    return JSON.stringify([
      value?.started_at,
      value?.ended_at,
      value?.seconds,
      value?.from_location,
      value?.to_location,
    ]);
  }
  return JSON.stringify([
    value?.timestamp,
    value?.route_id,
    value?.destination_station,
    value?.platform_location,
  ]);
}

function unionEvidence(primary, secondary, field) {
  const merged = new Map();
  for (const value of [...(primary || []), ...(secondary || [])]) {
    const key = evidenceKey(value, field);
    if (!merged.has(key)) merged.set(key, value);
  }
  return [...merged.values()];
}

function mergeNestedCollection(primary, secondary, field) {
  const merged = (primary || []).map((value) => structuredClone(value));

  for (const [secondaryIndex, secondaryValue] of (secondary || []).entries()) {
    let matchIndex = secondaryValue?.id == null
      ? -1
      : merged.findIndex((value) => value?.id === secondaryValue.id);
    if (matchIndex < 0 && merged[secondaryIndex]
      && (secondaryValue?.id == null || merged[secondaryIndex]?.id == null)) {
      matchIndex = secondaryIndex;
    }
    if (matchIndex < 0) {
      merged.push(structuredClone(secondaryValue));
      continue;
    }

    const primaryValue = merged[matchIndex];
    const combined = { ...secondaryValue, ...primaryValue };
    if (field === "interchanges"
      && (Array.isArray(primaryValue.walk_samples) || Array.isArray(secondaryValue.walk_samples))) {
      combined.walk_samples = unionEvidence(
        primaryValue.walk_samples,
        secondaryValue.walk_samples,
        "walk_samples",
      );
    }
    merged[matchIndex] = combined;
  }

  return merged;
}

function mergeImportedRecord(current, incoming) {
  const currentTime = recordTime(current);
  const incomingTime = recordTime(incoming);
  const incomingIsNewer = incomingTime !== null
    && (currentTime === null || incomingTime > currentTime);
  const preserveLocalTombstone = current.is_deleted === true;
  const primary = preserveLocalTombstone || !incomingIsNewer ? current : incoming;
  const secondary = primary === current ? incoming : current;
  const merged = { ...secondary, ...primary };

  for (const field of ["gps_samples", "train_arrivals"]) {
    if (Array.isArray(current[field]) || Array.isArray(incoming[field])) {
      merged[field] = unionEvidence(primary[field], secondary[field], field);
    }
  }
  if (Array.isArray(current.photo_ids) || Array.isArray(incoming.photo_ids)) {
    merged.photo_ids = [...new Set([...(primary.photo_ids || []), ...(secondary.photo_ids || [])])];
  }
  for (const field of ["interchanges", "exits"]) {
    if (Array.isArray(current[field]) || Array.isArray(incoming[field])) {
      merged[field] = mergeNestedCollection(primary[field], secondary[field], field);
    }
  }

  if (preserveLocalTombstone) {
    merged.is_deleted = true;
    merged.deleted_at = current.deleted_at || merged.deleted_at || null;
  }
  return merged;
}

export async function importRecords(data, { replace = false } = {}) {
  const db = await openTransitDB();
  const transaction = db.transaction(STORE_NAMES, "readwrite");

  try {
    for (const storeName of STORE_NAMES) {
      const store = transaction.objectStore(storeName);
      if (replace) store.clear();
      for (const record of data[storeName] || []) {
        const incoming = structuredClone(record);
        if (replace) {
          store.put(incoming);
          continue;
        }
        const getRequest = store.get(incoming.id);
        getRequest.onsuccess = () => {
          const current = getRequest.result;
          store.put(structuredClone(current ? mergeImportedRecord(current, incoming) : incoming));
        };
      }
    }
  } catch (error) {
    transaction.abort();
    throw error;
  }

  await transactionAsPromise(transaction);
}

export async function deleteTransitDatabaseForTests() {
  if (databasePromise) {
    const db = await databasePromise;
    db.close();
    databasePromise = undefined;
  }

  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Database deletion blocked"));
  });
}
