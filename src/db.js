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
  const current = await getRecord(storeName, id);
  if (!current) throw new Error(`${storeName} record not found: ${id}`);
  const next = updater(structuredClone(current));
  await putRecord(storeName, next);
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

export async function readAllData() {
  const entries = await Promise.all(
    STORE_NAMES.map(async (storeName) => [storeName, await getAllRecords(storeName)]),
  );
  return Object.fromEntries(entries);
}

export async function importRecords(data, { replace = false } = {}) {
  const db = await openTransitDB();
  const transaction = db.transaction(STORE_NAMES, "readwrite");

  try {
    for (const storeName of STORE_NAMES) {
      const store = transaction.objectStore(storeName);
      if (replace) store.clear();
      for (const record of data[storeName] || []) {
        store.put(structuredClone(record));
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
