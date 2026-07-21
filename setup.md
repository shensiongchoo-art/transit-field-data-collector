# Transit Field Data Collector — Build and Continuation Record

## Build status

The collector is a dependency-free, mobile-first PWA that runs from static hosting. It implements route collection, station surveys, offline persistence, crash recovery, photo capture, CSV/JSON export, JSON restore, ordered rail references, and a disabled future bus-mode stub. There is no account, backend, map, analytics service, or network runtime dependency.

The runtime is plain HTML, CSS, and JavaScript modules. Node.js is used only for local tests, the development server, and deterministic PNG icon generation.

## Important design decisions

- Product name: **Transit Field Data Collector**, taken directly from the build prompt.
- Capture data is committed to IndexedDB before the UI reports success. A STATION tap stamps its ISO timestamp synchronously, writes a record with the best current GPS snapshot, and leaves an editable pending row without interrupting the capture controls. If the app closes before naming, the unnamed arrival remains in the resumable log.
- A continuous geolocation watch maintains a recent fix. Every capture also starts a non-blocking fresh-position request. Initial and later fixes are retained in `gps_samples`; location never gates or cancels a record. `enableHighAccuracy: true` is a request only. Web Geolocation does not expose GNSS/Wi-Fi/cell/fused provider type or satellite strength, so records explicitly keep `location_provider: "not_exposed"` and `high_accuracy_requested: true`.
- The prompt omitted `gps_status` from station surveys and omitted GPS accuracy/status from photos. Both were added. Sessions also store their start-time GPS snapshot for consistent provenance.
- The prompt required soft deletion without defining fields. Mutable individual observations use `is_deleted`, `deleted_at`, and `updated_at`; those rows remain in exports as audit tombstones. Home’s explicit **Remove unfinished session** action is different: it uses one IndexedDB transaction to permanently delete the unfinished parent plus all linked capture rows and photo blobs. Completed sessions are rejected.
- Station-survey drafts are written as soon as a station session starts. Timestamped arrivals, walk-timer actions, exclusions, and checklist chips save immediately; typed form fields use a short autosave debounce. `is_complete` and `completed_at` distinguish drafts from completed checklists.
- Station-survey sections use native, default-collapsed disclosures with compact saved-state summaries. Tap-accessible native help disclosures explain every question with a purpose and example; their open state is UI-only and is preserved across same-survey rerenders. Completion flags change only through their explicit controls.
- An interchange walk timer persists `_walk_started_at`; therefore refresh/background time is retained. `walk_seconds` is filled on Stop and stored with physical endpoints, path, movement mode, and conditions. Unknown `covered` values remain `null` until observed.
- Photos keep the app position in `lat`/`long` and embedded coordinates separately in `exif_lat`/`exif_long`. Embedded GPS never overwrites the app observation. The local parser handles JPEG EXIF and scans HEIC/HEIF data for EXIF or TIFF payloads; stripped or unreadable metadata is recorded rather than treated as an error. Startup resumes any EXIF analysis interrupted after the photo blob was committed.
- Photo insertion and attachment to a route point or station survey occur in one IndexedDB transaction.
- Crowding is sticky: the selected value applies to the next station arrival and remains selected until changed or cleared.
- `rail-reference.json` supplies ordered route/station selectors for six MRT/LRT lines, KL Monorail, two KTM Komuter lines, and two KLIA rail services. It is generated from official feeds and private planner aliases. The existing reference seed remains supplemental; free text always remains available and recorded observations override suggestions only for that record.
- Export JSON is the lossless interchange format. Photo blobs are base64-encoded there. Photo CSV contains metadata and points to the combined JSON instead of duplicating large binary data.
- Import is an atomic merge by record ID. The newer matching record wins, append-only GPS/arrival/photo evidence and nested interchange/exit/walk evidence are combined, local tombstones are preserved, and nonmatching local rows remain. Derived metrics are ignored on import and recomputed on the next export.
- The Captured Data **Preview** tab reads IndexedDB directly and creates temporary local object URLs only for photo thumbnails. It does not serialize, share, or download records. Object URLs are revoked on rerender or view exit.

## Project layout

- `index.html` — app shell, route controls, dialogs, captured-data preview, and export/restore UI.
- `styles.css` — mobile-first layout, large one-hand controls, safe-area support.
- `src/app.js` — UI state, capture ordering, session recovery, survey drafts, photos, EXIF parsing.
- `src/db.js` — IndexedDB schema, migrations, queries, soft deletion, atomic unfinished-session cascade removal, photo links, and import.
- `src/geolocation.js` — continuous browser location tracking, synchronous snapshots, non-blocking fresh fixes, and provider-unknown provenance.
- `src/export.js` — derived metrics, quality summary, RFC4180 CSV, lossless JSON, restore.
- `src/reference-data.js` — seed loading, aliases, recent-first search, haversine/nearest station.
- `stations-seed.json` — bundled runtime station reference.
- `rail-reference.json` — ordered operator, route, direction, and station selection reference.
- `photo-analysis-master.csv` — field provenance only; it is not imported into capture tables.
- `manifest.webmanifest`, `service-worker.js`, `assets/` — install/offline package.
- `tests/` — data, geolocation, export/round-trip, and PWA asset tests.
- `scripts/static-server.mjs` — zero-dependency local static server.
- `scripts/generate-icons.mjs` — reproducible 192/512 PNG icon generator.
- `scripts/build-rail-reference.py` — rebuilds the ordered rail reference from supplied GTFS ZIPs.

The `*:Zone.Identifier` files are Windows download metadata. They are not runtime inputs and can be omitted from deployment.

## IndexedDB schema

Database: `transit-field-data-collector`, version 1.

Object stores:

1. `sessions`
2. `route_points`
3. `station_surveys`
4. `photos`
5. `bus_route_points`

All stores use `id` as the key path. Capture stores are indexed by `session_id` and `timestamp`; station-linked stores have appropriate station/stop indexes. Bus storage exists, but its UI is deliberately disabled.

The capture-wide raw `gps_status` values are retained for compatibility:

- `ok` — a recent or fresh usable fix.
- `stale` — coordinates exist, but the watched fix is older than 30 seconds.
- `acquiring` — no fix yet.
- `denied` — permission denied.
- `unavailable` — the device could not determine a position.
- `timeout` — fresh-position request timed out.
- `unsupported` — no browser geolocation support.
- `error` — unclassified geolocation failure.

The visible UI calls this **Location**, not GPS, because the source is opaque. `gps_accuracy_m` is the browser/OS-reported horizontal 95% confidence radius in metres. The current collector heuristics are narrow at 50 m or less, wide at 51–200 m, and very wide above 200 m. The header recalculates staleness every five seconds even when the watch emits no new callback.

When adding schema version 2, increase `DB_VERSION` in `src/db.js` and append a migration to `MIGRATIONS`. Never modify a shipped migration in place. An upgrade must preserve all existing capture rows and photo blobs.

## Reference data provenance and limitations

`rail-reference.json` version 2026-07-19 covers MRT Kajang/Putrajaya, LRT Ampang/Kelana Jaya/Sri Petaling/Shah Alam, KL Monorail, KTM Komuter Seremban/Port Klang, KLIA Ekspres, and KLIA Transit. Buses and BRT are deliberately excluded. This catalog drives selection only and must never replace captured names or coordinates.

The committed artifact was produced by generator version 1.1.0 from these frozen inputs:

- Prasarana Rapid Rail GTFS `prasarana-rapid-rail-20260719.zip`: SHA-256 `079a1b5d72cbecd923a7271468c45572d36b60d2947acb497f440d1bd4888467`.
- KTMB GTFS `ktmb-20260719.zip`: SHA-256 `5e27971b663b8bc55239add6b213aedd73cd4bb392b9332cf799116f6c9a6138`.
- Transit-planner `station_catalog.json`: SHA-256 `1be1792e38ad41d47bcedc76e818639ecc98eb792dfc54e737869d5540f4b04a`, planner revision `651fa4a43ec486c093997c09dc35a37b95070b28`.

With those files at the recorded paths, the exact regeneration command is:

```bash
python3 scripts/build-rail-reference.py --prasarana /tmp/prasarana-rapid-rail-20260719.zip --ktmb /tmp/ktmb-20260719.zip --planner-catalog /tmp/transit-planner-reference/frontend/src/app/station_catalog.json --planner-revision 651fa4a43ec486c093997c09dc35a37b95070b28 --retrieved 2026-07-19 --generated-on 2026-07-19 --output rail-reference.json
```

The JSON metadata repeats the input hashes, generator path/version/hash, planner revision, and command. ERL has no GTFS input in this build: its station order is maintained explicitly in the generator from the official product page, which the script does not parse. ERL coordinates and enriched aliases come from the planner catalog; omitting that optional input leaves ERL coordinates null and will not reproduce the committed artifact byte-for-byte.

`stations-seed.json` identifies itself as `klang-valley-stations-seed` version 0.2.1, generated 2026-07-18 from the supplied field ride and photo-EXIF analysis, with Prasarana GTFS intended as the fallback coordinate source.

Current contents:

- 52 stations across PY, KG, SA, and KTM references.
- 9 stations without coordinates; they remain searchable but are skipped by nearest-station calculations.
- 32 stations marked `needs_verification`.
- Several station-line codes remain `null`.
- Reference-only platform notes include values outside the survey enum and are not coerced into survey answers.

This seed is a partial supplemental catalog, not the ordered route source. Preserve `null` rather than guessing coordinates or codes.

`photo-analysis-master.csv` has 75 photo rows and four frozen GPS fixes. It contains time-of-day rather than full ISO timestamps and lacks capture IDs, sessions, accuracy, and GPS status, so it is provenance rather than re-importable application data.

## Export contract

One export action creates:

- `sessions.csv`
- `route_points.csv`
- `station_surveys.csv`
- `photos.csv`
- `bus_route_points.csv`
- one combined `.json`

Names include scope and export time. The app first attempts multi-file Web Share. If the browser cannot share those files, or sharing fails/cancels, visible download links are produced.

The combined JSON contains:

- `format: "transit-field-data-collector-export"`
- `schema_version`
- `exported_at`
- all selected table data
- data-quality summary
- derived metrics per session

Derived metrics are computed from nondeleted route rows at export time:

- hop seconds between consecutive arrivals, subtracting the union of matched pause and transfer-walk intervals;
- dwell seconds from doors-open/doors-closed pairs;
- transfer-walk seconds from matched start/end pairs;
- consecutive GPS dropout zones where status is not `ok`.

The quality percentage uses retained location samples across route points, station surveys, photos, and bus points in the selected scope. The summary separately counts wide/reference-only samples (reported accuracy over 50 metres or unknown), and raw status counts remain in JSON. The 50/200 metre UI bands are collector heuristics; W3C defines the reported accuracy value itself as a 95% confidence radius.

CSV cells are quoted and nested structures are JSON-encoded. User strings that begin with spreadsheet formula characters are prefixed with an apostrophe in CSV only. Combined JSON retains the exact value.

## Run locally

Requirements: Node.js 20 or newer for the helper commands. The deployed app itself has no Node requirement.

```bash
npm run serve
```

Open `http://127.0.0.1:4173`. The local server uses the environment variable `TRANSIT_COLLECTOR_PORT` when a different port is needed.

Run all automated checks:

```bash
npm run check
```

Regenerate raster icons after changing the visual source:

```bash
node scripts/generate-icons.mjs
```

## Static deployment

Serve the project root over HTTPS. Geolocation and service workers require a secure context except on localhost.

For GitHub Pages:

1. Put these files at the published branch/directory root.
2. Enable Pages for that branch/directory.
3. Open the deployed subpath once while online.
4. Confirm the service worker controls the page, then install/add it to the home screen.
5. Test a reload in airplane mode before fieldwork.

All runtime paths are relative, so repository subpaths are supported. Do not add CDN imports: first-use offline caching depends on every runtime asset being local.

When releasing changed runtime files, increment `CACHE_VERSION` in `service-worker.js`. The new worker preloads a new core cache, deletes older app-cache versions during activation, and falls back to `index.html` for offline navigation.

## Acceptance verification

Automated tests cover:

- station normalization, safe aliases, recent-first search, null-coordinate exclusion, and haversine distance;
- ordered rail route coverage, station order, destination-direction selection, and expected-station progression;
- nonblocking unsupported/denied GPS and synchronous watched-fix snapshots;
- provider-unknown/high-accuracy-request provenance and location-quality boundaries;
- atomic unfinished-session cascade removal while preserving unrelated sessions;
- captured-data Preview tab and accessible tab/location-explainer contracts;
- hop/pause/transfer/dwell/dropout metrics;
- data-quality calculations and CSV quoting/formula protection;
- combined JSON photo-blob round trip and per-session filtering;
- required stores, manifest fields, icons, runtime asset paths, and offline navigation fallback.

Before a field release, run this physical-device matrix because a headless mobile browser is not bundled with the repository:

1. Android Chrome: install, deny GPS, capture, share/download, kill/reopen.
2. iOS Safari: Add to Home Screen, capture JPEG/HEIC, background/reopen, share/download.
3. Airplane mode: complete five fake stations, kill after a STATION tap but before naming, reopen and edit the pending row, export CSV/JSON.
4. Storage pressure: attach several large photos and confirm quota failures never report false capture success.
5. Lighthouse on the deployed HTTPS URL: PWA/manifest/service-worker and accessibility checks.

The repository checks validate implementation contracts, but real iOS/Android share sheets, camera formats, OS process killing, and install prompts can only be certified on those devices.

## Safe extension points

- Add bus UI against the existing `bus_route_points` store only after defining the exact stop/event controls; keep existing enum values import-compatible.
- New route events may be added to the label map and capture UI, but never change the meaning of shipped event values.
- Add reference stations by preserving the seed shape (`name`, `codes`, `lines`, nullable `lat`/`long`) and provenance fields.
- Keep exports backward-readable. Increment `EXPORT_SCHEMA_VERSION` only for a payload-breaking change and add an explicit restore migration.
- If a third-party EXIF library is introduced, vendor it locally and record its version/license; do not make field capture depend on a CDN.
- Keep all capture actions usable with one hand and keep STATION as the dominant bottom-half action.
