# Transit Field Data Collector — Field Methodology

Use this protocol when observations will be compared across collectors, dates, or downstream planner builds. Preserve raw timestamps and notes; derived summaries can always be recomputed.

## Observation confidence

Confidence describes how a fact was obtained, not whether its GPS coordinates look precise. Use the dedicated evidence control for each station survey and keep a note when the basis needs explanation:

- **Seen now** — directly observed and captured at the event, such as tapping STATION on arrival or reading a station sign in person.
- **Reference only** — recalled later, inferred, copied from a sign/source, or otherwise useful but not verified in the current observation.
- **Not observed** — explicitly checked but not seen or not available to inspect; this is different from an omitted field.

A useful note is `basis=tapped after doors opened`. Assign confidence to the specific claim: one record can have a direct event time and a reference-only station name. Never upgrade a claim merely because nearby coordinates are available. Keep contradictory observations and explain the discrepancy instead of silently replacing one.

## GPS coordinates and accuracy

Keep the app-provided `lat`, `long`, `gps_accuracy_m`, and `gps_status` together. Under the [W3C Geolocation specification](https://www.w3.org/TR/geolocation/#dom-geolocationcoordinates-accuracy), `accuracy` is a distance in metres expressing the radius of a 95% confidence area around the reported latitude/longitude. It is an uncertainty radius, not distance from the station, platform width, or proof that the position is correct.

- Tap the observed event on time; never wait for GPS.
- Preserve null coordinates and the status when no fix is available.
- Treat `stale` fixes and repeated identical fixes cautiously, especially underground.
- Do not average frozen or poor fixes into a station coordinate without reviewing time, status, and accuracy.
- App GPS and photo EXIF GPS are separate observations; compare them but do not overwrite one with the other.

## Service frequency observations

Do not publish a service frequency from a single train or a single gap. For each observation window, record:

- route, direction, station/platform, date, local start/end time, and timezone;
- weekday/weekend/public-holiday context and peak/off-peak context;
- disruption, crowding, short-turn, or other exceptional-service notes that may change service;
- every observed arrival or departure timestamp using one consistent event definition.

Capture at least three consecutive intervals when practical, and repeat the same day/time context on another date before treating it as typical. Retain the raw intervals. Summarize sample count, median, and range; label small or disrupted samples rather than presenting them as timetable frequency. Never merge opposite directions or materially different time windows.

The collector intentionally has no general weather field. Daily forecast weather does not describe rail service reliably. Record a condition only where it materially affects a specific observation—for example, a wet uncovered walking path or flood-related service disruption.

## Walking and interchange timing

Walking time is path-specific. In the interchange note, identify both endpoints and the route taken—for example, `northbound platform lift door → paid-area KJ platform marker 3`. Also record direction, paid/unpaid boundary, stairs/escalator/lift choice, accessibility needs, crowding, and whether waiting for a lift, crossing, or fare gate is included.

Start and stop the timer at the same physical landmarks on every repeat. Repeat each direction because gradients, escalators, gates, and platform access can differ. Do not generalize one path to a whole station or convert an able-bodied escalator timing into an accessible-route claim. If the path changes or a wrong turn occurs, retain the run with a note and exclude it explicitly from representative summaries.

## Rail reference sources and scope

`rail-reference.json` is a route/station selection aid generated on 2026-07-19; it is not field truth. Its recorded sources are:

- Rapid Rail MRT/LRT/Monorail: [Malaysia government Prasarana static GTFS endpoint](https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl).
- KTM Komuter: [Malaysia government KTMB static GTFS endpoint](https://api.data.gov.my/gtfs-static/ktmb).
- KLIA Ekspres/Transit: [KLIA Ekspres official KLIA Transit page](https://www.kliaekspres.com/products-fares/klia-transit/).

The separate `stations-seed.json` is a partial field-derived supplement and retains null or verification flags where facts are uncertain. A typed field observation overrides an autocomplete suggestion for that record; it does not automatically redefine the network-wide station fact. When regenerating either reference, retain its source URL, retrieval date, transformation script/version, and unresolved discrepancies.

Buses are intentionally excluded from `rail-reference.json` and from the current user interface. The `bus_route_points` store/export exists only as a future-compatible stub; do not interpret an empty bus table as evidence that no bus service exists. Bus routes require their own source provenance and field protocol before collection is enabled.
