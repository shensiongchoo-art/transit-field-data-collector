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

  delete(id) {
    return this.transaction.request(() => this.data.records.delete(id));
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

test("removing an unfinished session atomically cascades to every child store", async () => {
  await db.putRecord("sessions", { id: "discard-me", started_at: "2026-07-18T13:00:00Z", ended_at: null });
  await db.putRecord("sessions", { id: "keep-me", started_at: "2026-07-18T13:10:00Z", ended_at: null });
  for (const storeName of db.STORE_NAMES.filter((name) => name !== "sessions")) {
    const discarded = { id: `discard-${storeName}`, session_id: "discard-me" };
    if (storeName === "photos") discarded.blob = new Blob(["photo"]);
    await db.putRecord(storeName, discarded);
    await db.putRecord(storeName, { id: `keep-${storeName}`, session_id: "keep-me" });
  }

  const result = await db.deleteUnfinishedSession("discard-me");
  assert.equal(result.total_records, 5);
  assert.equal(await db.getRecord("sessions", "discard-me"), undefined);
  assert.ok(await db.getRecord("sessions", "keep-me"));
  for (const storeName of db.STORE_NAMES.filter((name) => name !== "sessions")) {
    assert.equal((await db.getRecordsBySession(storeName, "discard-me")).length, 0);
    assert.equal((await db.getRecordsBySession(storeName, "keep-me")).length, 1);
  }
});

test("only live unfinished sessions can be removed", async () => {
  await db.putRecord("sessions", {
    id: "completed-session",
    started_at: "2026-07-18T14:00:00Z",
    ended_at: "2026-07-18T14:30:00Z",
  });
  await assert.rejects(db.deleteUnfinishedSession("completed-session"), /Completed sessions/);
  await db.putRecord("sessions", {
    id: "already-removed-session",
    started_at: "2026-07-18T14:45:00Z",
    ended_at: null,
    is_deleted: true,
  });
  await assert.rejects(db.deleteUnfinishedSession("already-removed-session"), /already been removed/);
  await assert.rejects(db.deleteUnfinishedSession("missing-session"), /not found/);
  assert.ok(await db.getRecord("sessions", "completed-session"));
  assert.ok(await db.getRecord("sessions", "already-removed-session"));
});

test("record updates are synchronous read-modify-write operations", async () => {
  await db.putRecord("route_points", { id: "atomic-update", station_name: null, gps_samples: [] });
  await db.updateRecord("route_points", "atomic-update", (record) => ({
    ...record,
    station_name: "KL Sentral",
    gps_samples: [...record.gps_samples, { id: "fix-1" }],
  }));
  assert.deepEqual(await db.getRecord("route_points", "atomic-update"), {
    id: "atomic-update",
    station_name: "KL Sentral",
    gps_samples: [{ id: "fix-1" }],
  });
  await assert.rejects(
    db.updateRecord("route_points", "atomic-update", async (record) => record),
    /must return an object synchronously/,
  );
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

test("merge import protects newer local fields and unions append-only evidence", async () => {
  await db.putRecord("station_surveys", {
    id: "merge-survey",
    session_id: "newer",
    updated_at: "2026-07-18T12:10:00Z",
    note: "newer local note",
    gps_samples: [
      { id: "gps-local", gps_status: "ok" },
      { id: "gps-shared", gps_status: "ok" },
    ],
    train_arrivals: [
      { id: "arrival-local", is_excluded: false },
      { id: "arrival-shared", is_excluded: true },
    ],
    photo_ids: ["photo-local", "photo-shared"],
    interchanges: [{
      id: "interchange-shared",
      notes: "newer local path",
      walk_samples: [
        { id: "walk-local", seconds: 70 },
        { id: "walk-shared", seconds: 80 },
      ],
    }],
    exits: [{ id: "exit-local", label: "A" }],
  });

  await db.importRecords({
    station_surveys: [{
      id: "merge-survey",
      session_id: "newer",
      updated_at: "2026-07-18T12:00:00Z",
      note: "older imported note",
      legacy_only_field: "preserved for forward compatibility",
      gps_samples: [
        { id: "gps-imported", gps_status: "stale" },
        { id: "gps-shared", gps_status: "denied" },
      ],
      train_arrivals: [
        { id: "arrival-imported", is_excluded: false },
        { id: "arrival-shared", is_excluded: false },
      ],
      photo_ids: ["photo-imported", "photo-shared"],
      interchanges: [
        {
          id: "interchange-shared",
          notes: "older imported path",
          walk_samples: [
            { id: "walk-imported", seconds: 90 },
            { id: "walk-shared", seconds: 100 },
          ],
        },
        { id: "interchange-imported", notes: "import-only path", walk_samples: [] },
      ],
      exits: [{ id: "exit-imported", label: "B" }],
    }],
  });

  const merged = await db.getRecord("station_surveys", "merge-survey");
  assert.equal(merged.note, "newer local note");
  assert.equal(merged.legacy_only_field, "preserved for forward compatibility");
  assert.deepEqual(merged.gps_samples.map((sample) => sample.id), [
    "gps-local", "gps-shared", "gps-imported",
  ]);
  assert.equal(merged.gps_samples.find((sample) => sample.id === "gps-shared").gps_status, "ok");
  assert.deepEqual(merged.train_arrivals.map((arrival) => arrival.id), [
    "arrival-local", "arrival-shared", "arrival-imported",
  ]);
  assert.equal(merged.train_arrivals.find((arrival) => arrival.id === "arrival-shared").is_excluded, true);
  assert.deepEqual(merged.photo_ids, ["photo-local", "photo-shared", "photo-imported"]);
  assert.deepEqual(merged.interchanges.map((item) => item.id), [
    "interchange-shared", "interchange-imported",
  ]);
  assert.equal(merged.interchanges[0].notes, "newer local path");
  assert.deepEqual(merged.interchanges[0].walk_samples.map((sample) => sample.id), [
    "walk-local", "walk-shared", "walk-imported",
  ]);
  assert.equal(merged.interchanges[0].walk_samples[1].seconds, 80);
  assert.deepEqual(merged.exits.map((item) => item.id), ["exit-local", "exit-imported"]);
});

test("merge import accepts newer fields while retaining local append-only evidence", async () => {
  await db.putRecord("route_points", {
    id: "newer-import",
    updated_at: "2026-07-18T12:00:00Z",
    note: "older local note",
    gps_samples: [{ id: "gps-local" }],
    photo_ids: ["photo-local"],
  });

  await db.importRecords({
    route_points: [{
      id: "newer-import",
      updated_at: "2026-07-18T12:10:00Z",
      note: "newer imported note",
      gps_samples: [{ id: "gps-imported" }],
      photo_ids: ["photo-imported"],
    }],
  });

  const merged = await db.getRecord("route_points", "newer-import");
  assert.equal(merged.note, "newer imported note");
  assert.deepEqual(merged.gps_samples.map((sample) => sample.id), ["gps-imported", "gps-local"]);
  assert.deepEqual(merged.photo_ids, ["photo-imported", "photo-local"]);
});

test("merge import never resurrects a local tombstone", async () => {
  await db.putRecord("route_points", {
    id: "deleted-point",
    updated_at: "2026-07-18T12:00:00Z",
    is_deleted: true,
    deleted_at: "2026-07-18T12:00:00Z",
    note: "deleted locally",
    gps_samples: [{ id: "deleted-gps" }],
  });

  await db.importRecords({
    route_points: [{
      id: "deleted-point",
      updated_at: "2026-07-18T12:20:00Z",
      is_deleted: false,
      deleted_at: null,
      note: "newer live import",
      gps_samples: [{ id: "imported-gps" }],
    }],
  });

  const merged = await db.getRecord("route_points", "deleted-point");
  assert.equal(merged.is_deleted, true);
  assert.equal(merged.deleted_at, "2026-07-18T12:00:00Z");
  assert.equal(merged.note, "deleted locally");
  assert.deepEqual(merged.gps_samples.map((sample) => sample.id), ["deleted-gps", "imported-gps"]);
});

test("replace import still clears stores and uses imported records verbatim", async () => {
  await db.putRecord("sessions", { id: "replace-old", updated_at: "2026-07-18T13:00:00Z" });
  await db.putRecord("route_points", {
    id: "replace-point",
    updated_at: "2026-07-18T13:00:00Z",
    gps_samples: [{ id: "local-only" }],
  });

  const replacement = {
    id: "replace-point",
    updated_at: "2026-07-18T12:00:00Z",
    gps_samples: [{ id: "import-only" }],
  };
  await db.importRecords({
    sessions: [{ id: "replace-new", updated_at: "2026-07-18T12:00:00Z" }],
    route_points: [replacement],
  }, { replace: true });

  assert.equal(await db.getRecord("sessions", "replace-old"), undefined);
  assert.deepEqual(await db.getRecord("sessions", "replace-new"), {
    id: "replace-new", updated_at: "2026-07-18T12:00:00Z",
  });
  assert.deepEqual(await db.getRecord("route_points", "replace-point"), replacement);
});
