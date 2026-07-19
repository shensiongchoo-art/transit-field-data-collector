import assert from "node:assert/strict";
import test from "node:test";

class NameList {
  constructor(values = []) { this.values = values; }
  contains(value) { return this.values.includes(value); }
  add(value) { if (!this.contains(value)) this.values.push(value); }
}

class FakeTransaction {
  constructor(db, storeNames) {
    this.db = db;
    this.storeNames = Array.isArray(storeNames) ? storeNames : [storeNames];
    this.pending = 0;
    this.aborted = false;
    this.completionScheduled = false;
    this.scheduleCompletion();
  }

  objectStore(name) {
    if (!this.db.stores.has(name)) throw new Error(`Missing fake store: ${name}`);
    return new FakeStore(this.db.stores.get(name), this);
  }

  request(operation) {
    const request = {};
    this.pending += 1;
    queueMicrotask(() => {
      if (this.aborted) return;
      try {
        request.result = operation();
        request.onsuccess?.();
      } catch (error) {
        request.error = error;
        request.onerror?.();
        this.error = error;
        this.abort();
      } finally {
        this.pending -= 1;
        this.scheduleCompletion();
      }
    });
    return request;
  }

  scheduleCompletion() {
    if (this.completionScheduled) return;
    this.completionScheduled = true;
    setTimeout(() => {
      this.completionScheduled = false;
      if (!this.aborted && this.pending === 0) this.oncomplete?.();
      else if (!this.aborted) this.scheduleCompletion();
    }, 0);
  }

  abort() {
    if (this.aborted) return;
    this.aborted = true;
    queueMicrotask(() => this.onabort?.());
  }
}

class FakeStore {
  constructor(data, transaction) {
    this.data = data;
    this.transaction = transaction;
    this.indexNames = new NameList([...data.indexes.keys()]);
  }

  createIndex(name, keyPath) {
    this.data.indexes.set(name, keyPath);
    this.indexNames.add(name);
  }

  put(record) {
    return this.transaction.request(() => {
      this.data.records.set(record.id, structuredClone(record));
      return record.id;
    });
  }

  get(id) {
    return this.transaction.request(() => {
      const record = this.data.records.get(id);
      return record ? structuredClone(record) : undefined;
    });
  }

  getAll() {
    return this.transaction.request(() => [...this.data.records.values()].map((record) => structuredClone(record)));
  }

  clear() {
    return this.transaction.request(() => this.data.records.clear());
  }

  index(name) {
    const keyPath = this.data.indexes.get(name);
    if (!keyPath) throw new Error(`Missing fake index: ${name}`);
    return {
      getAll: (query) => this.transaction.request(() =>
        [...this.data.records.values()]
          .filter((record) => record[keyPath] === query)
          .map((record) => structuredClone(record))),
    };
  }
}

class FakeDatabase {
  constructor() {
    this.stores = new Map();
    this.objectStoreNames = new NameList();
  }

  createObjectStore(name) {
    const data = { records: new Map(), indexes: new Map() };
    this.stores.set(name, data);
    this.objectStoreNames.add(name);
    return new FakeStore(data, new FakeTransaction(this, name));
  }

  transaction(storeNames) { return new FakeTransaction(this, storeNames); }
  close() {}
}

const fakeDb = new FakeDatabase();
globalThis.IDBKeyRange = { only: (value) => value };
globalThis.indexedDB = {
  open() {
    const request = {};
    setTimeout(() => {
      request.result = fakeDb;
      request.transaction = new FakeTransaction(fakeDb, []);
      request.onupgradeneeded?.({ oldVersion: 0, newVersion: 1 });
      request.onsuccess?.();
    }, 0);
    return request;
  },
  deleteDatabase() {
    const request = {};
    setTimeout(() => request.onsuccess?.(), 0);
    return request;
  },
};

const db = await import("../src/db.js");

test("migration creates every prompt-required store and index contract", async () => {
  await db.openTransitDB();
  assert.deepEqual(fakeDb.objectStoreNames.values, db.STORE_NAMES);
  for (const name of db.STORE_NAMES) assert.ok(fakeDb.stores.get(name).indexes.size >= 2);
  assert.deepEqual(db.CROWDING_VALUES, ["empty", "ok", "packed"]);
  assert.ok(db.BUS_EVENT_TYPES.includes("stop_arrival"));
  assert.ok(!db.BUS_EVENT_TYPES.includes("station_arrival"));
});

test("records persist, query by session, and open sessions sort newest first", async () => {
  await db.putRecord("sessions", { id: "older", started_at: "2026-07-18T10:00:00Z", ended_at: null });
  await db.putRecord("sessions", { id: "newer", started_at: "2026-07-18T11:00:00Z", ended_at: null });
  await db.putRecord("route_points", { id: "point", session_id: "newer", timestamp: "2026-07-18T11:01:00Z" });
  assert.equal((await db.getRecord("route_points", "point")).session_id, "newer");
  assert.deepEqual((await db.getRecordsBySession("route_points", "newer")).map((row) => row.id), ["point"]);
  assert.deepEqual((await db.getOpenSessions()).map((row) => row.id), ["newer", "older"]);
});

test("soft delete retains an audit tombstone", async () => {
  await db.softDeleteRecord("route_points", "point", "2026-07-18T11:02:00Z");
  const record = await db.getRecord("route_points", "point");
  assert.equal(record.is_deleted, true);
  assert.equal(record.deleted_at, "2026-07-18T11:02:00Z");
});

test("photo and parent attachment commit together", async () => {
  await db.putRecord("route_points", { id: "station", session_id: "newer", photo_ids: [], is_deleted: false });
  const parent = await db.putPhotoWithLink({ id: "photo", session_id: "newer", blob: new Blob(["x"]) }, "route_points", "station");
  assert.deepEqual(parent.photo_ids, ["photo"]);
  assert.equal((await db.getRecord("photos", "photo")).blob.size, 1);
  assert.deepEqual((await db.getRecord("route_points", "station")).photo_ids, ["photo"]);
});

test("import merges all stores and readAllData returns complete tables", async () => {
  await db.importRecords({
    sessions: [{ id: "imported", started_at: "2026-07-18T12:00:00Z", ended_at: "2026-07-18T12:10:00Z" }],
    route_points: [{ id: "imported-point", session_id: "imported" }],
  });
  const data = await db.readAllData();
  assert.equal(data.sessions.some((row) => row.id === "imported"), true);
  assert.equal(data.route_points.some((row) => row.id === "imported-point"), true);
  assert.deepEqual(Object.keys(data), db.STORE_NAMES);
});
