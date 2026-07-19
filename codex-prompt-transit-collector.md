# Codex Build Prompt — Transit Field Data Collector (PWA)

## Role & context
You are building a mobile-first Progressive Web App for a solo transit data
collector in the Klang Valley, Malaysia. The collector rides MRT/LRT/KTM/monorail
and KLIA rail services and records in-person observations (station positions, hop
times, interchange walks, facilities, anomalies) used to compare with a separate
transit planner app. Observations are evidence, not automatically network truth.
Design was done by Claude; you are the builder. Do not redesign — build to this
spec. Ask before deviating.

## Hard requirements (non-negotiable)
1. **PWA, offline-first.** All capture works with zero connectivity. Data persists
   in IndexedDB. Installable to home screen (manifest + service worker). Field
   test today lost cellular signal mid-route — offline capture is the reason this
   tool exists.
2. **One-handed, one-tap capture** while standing in a moving train. Primary
   actions must be large tap targets in the bottom half of the screen.
3. **No accounts, no backend for v1.** Single user. Export is the sync mechanism.
4. **Export**: one tap produces (a) CSV per table and (b) a single combined JSON,
   via Web Share API (share sheet → AirDrop/email/files) with download fallback.
5. **Every record** stores: ISO-8601 device timestamp, GPS lat/long, GPS accuracy
   (metres), session ID. If GPS unavailable, store nulls + `gps_status` flag —
   never block the capture on GPS.
6. Plain vanilla stack preferred: HTML + CSS + vanilla JS (or Preact if justified).
   No heavy frameworks. Must run from static hosting (GitHub Pages / any static
   server).
7. Deliver `setup.md` (build/config record: decisions made, how to deploy, how to
   extend — written for a future AI model or developer to continue the work) and
   `user-guide.md` (how the human collector uses it in the field, checklist style).
   Update both as you build. This is a standing requirement for all builds.
8. **Preserve uncertainty and provenance.** Keep every raw GPS sample with its
   reported accuracy radius, time, and capture position (train/platform/concourse/
   entrance/outside). Never turn an on-train fix into a station centre or infer an
   indoor walking distance from GPS. Reference values must stay distinguishable
   from facts directly observed in the current survey.

## Data model (IndexedDB)

### sessions
- id, started_at, ended_at, mode (route|station|bus), operator_id, route_id,
  line_code, start_station, destination_station, service_date, day_type,
  service_period, observation_context, evidence_level, free_note
- Do not add a generic weather field. Store only a condition that materially
  affects a specific service or walking observation.

### route_points  (Route mode — the core table)
- id, session_id, timestamp, lat, long, gps_accuracy_m, gps_status
- event_type: enum [station_arrival, doors_open, doors_closed, departed,
  transfer_walk_start, transfer_walk_end, pause, resume, anomaly, note]
- station_name (typed or picked), station_code (optional), line_code
- anomaly_type (nullable): enum [skipped_station, station_closed, signal_lost,
  gps_lost, service_disruption, other]
- crowding (nullable): enum [empty, ok, packed]
- note (nullable, free text)
- photo_ids (array, nullable)
- operator/route/destination provenance, observation_context, evidence_level,
  gps_samples (append-only array; initial and later fixes are never overwritten)

### station_surveys  (Station mode)
- id, session_id, timestamp, lat, long, gps_accuracy_m
- station_name, station_code, line_codes (array)
- platform_type: enum [elevated, at_grade, underground, half_sunken]
- operational_status: enum [operational, closed, passthrough_only, unknown]
- reference station identity and its provenance/evidence must be separate from
  the observed/typed identity
- interchanges: array of { to_route_id, transfer_type: paid|unpaid|null,
  from_location, to_location, mobility_mode, walk_condition, path_description,
  covered: bool|null, walk_samples[] with raw start/end/duration/exclusion, notes }
- exits: array of { label, leads_to }
- facilities: multi-select [lift, escalator, toilet, surau, parking, park_and_ride,
  feeder_bus, taxi_stand, bike_parking, shops, atm]
- facility_condition_notes (free text)
- accessibility: { lift_working: bool|null, level_boarding: bool|null,
  platform_gap_note }
- feeder_bus_routes (array of strings)
- fare_gate_type (free text), first_last_train_note (free text)
- photo_ids (array)
- gps_samples (append-only), observation_context, evidence_level, and explicit
  checked/not-checked flags for empty interchange/exit/facility groups
- train_arrivals: raw timestamp samples tagged with route, destination, platform,
  service date/day/time band/timezone and exclusion status; do not infer typical
  frequency from one trip or one interval

### photos
- id, session_id, timestamp, lat, long, blob (stored in IndexedDB),
  caption, linked_station_name
- Capture via <input type="file" capture="environment"> or getUserMedia.
- IMPORTANT: read EXIF GPS from the photo if present, but ALSO stamp the app's
  own geolocation at capture time (EXIF can be stripped/missing).

### bus_* (stub only)
- Create the object stores and enum values for bus mode (bus_route_points
  mirroring route_points with stop_name instead of station_name) but hide the UI
  behind a disabled "Coming soon" tab. Do not build bus UI in v1.

## UI spec

### Home
- Two big buttons: "Route Collection" / "Station Survey". Bus tab greyed out.
- Resume banner if an unfinished session exists (crash/refresh safe — sessions
  auto-persist every event).

### Route mode screen (the money screen)
- Sticky header: operator/route picker + destination-station list + elapsed time.
- Giant primary button: **"STATION"** → captures GPS+time instantly and leaves an
  editable pending name without blocking the next Doors Open/Closed tap. Show
  expected stations as one-tap choices from the selected ordered route; free
  typing remains available later. Capture never waits on naming or GPS.
- Secondary row of tap buttons: Doors Open · Doors Closed · Transfer Start ·
  Transfer End · Pause/Resume.
- Anomaly button (warning colour) → quick-pick anomaly_type.
- Crowding: 3-segment control (empty/ok/packed), optional, sticky per hop.
- Camera button → photo attaches to the most recent station point.
- Running log list (latest on top) with computed hop time badges, editable
  (tap a row to fix a typo'd name — edits allowed, deletions soft-only).
- Undo last action (single-level is enough).

### Station survey screen
- Checklist-style form matching station_surveys schema. Multi-selects as tap
  chips, not dropdowns. Walk-timer widget: Start/Stop button pair that fills
  append-only walk sample for an interchange entry. Support multiple paths/runs
  and retain excluded mistakes instead of deleting them.

### Export screen
- Per-session and all-data export. CSV per table + combined JSON.
- Include a data-quality summary: points captured, % with GPS, wide/reference-only
  GPS samples, and anomalies count.

## Bundled reference data
- Ship ordered route/station JSON for all in-scope Rapid Rail MRT/LRT/Monorail,
  Klang Valley KTM Komuter, KLIA Ekspres, and KLIA Transit services. Exclude BRT/
  bus. Generate it from current official feeds and the transit-planner catalog,
  retaining source URLs and retrieval dates. Also ship station aliases for
  autocomplete and nearest-station suggestion ("You appear to be at: Kayu Ara —
  confirm?"). Source from public GTFS (Prasarana) or manually compiled list;
  document the source and date in setup.md. Nearest-station suggestion uses
  haversine on current GPS; ALWAYS confirmable/overridable by the user (new LRT3
  stations may be missing or mispinned in public data). A recorded observation
  overrides a suggestion for that record, but does not silently redefine the
  network-wide reference.

## Derived metrics (computed at export time, in the JSON)
- hop_seconds between consecutive station_arrival events (exclude pause/resume
  gaps and transfer walks)
- dwell_seconds where doors_open + doors_closed pairs exist
- transfer walk_seconds from transfer_walk_start/end pairs
- gps_dropout_zones: consecutive points with gps_status != ok

## Build order (phased — delegate grunt work to cheaper models where possible)
Phase 1 (senior model): project skeleton, service worker, IndexedDB schema +
  migration layer, geolocation wrapper with accuracy/status handling. This is the
  reliability core — do not delegate.
Phase 2 (cheap model OK): Route mode UI per spec above. Fully specified — build
  exactly as written.
Phase 3 (cheap model OK): Station survey form + Export screens (CSV/JSON
  serializers are mechanical).
Phase 4 (cheap model OK): bundled station JSON compilation + nearest-station
  suggestion + autocomplete wiring.
Phase 5 (senior model): offline/edge-case hardening — kill the app mid-capture,
  deny GPS permission, airplane mode, storage-full — and the resume-session flow.
  Then finalize setup.md + user-guide.md.

## Acceptance tests (must pass before done)
1. Airplane mode ON: complete a 5-station fake route session, kill and reopen the
   app mid-session, export CSV — zero data loss.
2. GPS denied: capture still works, gps_status recorded, no crashes, UI shows a
   subtle indicator (not a blocking modal).
3. STATION tap → GPS/timestamp latency: stamped within 1s of tap even if the name
   prompt is answered 30s later.
4. Export JSON reimports cleanly (write a tiny import function to prove round-trip).
5. Lighthouse PWA installability passes; works in iOS Safari and Android Chrome.

## Out of scope for v1 (do not build)
Backend sync, accounts, bus UI, map visualisation, multi-user, analytics
dashboards. The analysis happens downstream (Claude ingests the JSON export).
