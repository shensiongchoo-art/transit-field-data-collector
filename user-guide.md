# Transit Field Data Collector — Field Guide

## Before leaving

- [ ] Open the deployed app once with internet access.
- [ ] Add/install it on the phone home screen.
- [ ] Turn on location access if you want GPS. Capture still works when it is denied.
- [ ] Check that the GPS pill shows an uncertainty radius, such as `GPS ±24m`, or note its nonblocking warning.
- [ ] Make one practice session and export it.
- [ ] Confirm the share sheet or download links work on this phone.
- [ ] Charge the phone and leave enough storage for photos.
- [ ] Test one reload in airplane mode.

All records and photos stay in this browser’s local storage until exported. Clearing site data or deleting the installed web app may remove them, so export at the end of each field period.

## Start a route

- [ ] Tap **Route Collection**.
- [ ] Pick the operator/route, starting station, and destination station from the ordered lists.
- [ ] Confirm weekday/weekend/holiday context, time band, and starting capture position.
- [ ] Add a session note only when useful. There is no generic weather field.
- [ ] Tap **Start and save**.

An unfinished session appears on Home after a refresh, crash, or accidental close. Tap **Resume** to continue.

## Capture a route

- [ ] Select **Empty**, **OK**, or **Packed** before the next arrival if crowding matters. Tap the selected value again to clear it.
- [ ] Tap the large **STATION** button at the instant of arrival.
- [ ] The timestamp is saved without opening a blocking dialog. Tap the pending log row later to add or correct its name.

For the fastest moving-train flow, tap the highlighted expected-station button instead of **STATION**; the timestamp and route-matched name are saved in one tap. That name remains marked reference-only until you explicitly change its evidence while editing. The next expected stations advance automatically. Free text remains available when the reference is wrong.

Use the smaller event buttons as observed:

- **Doors Open** — doors begin opening.
- **Doors Closed** — doors finish closing.
- **Transfer Start / Transfer End** — start/end of an interchange walk.
- **Pause / Resume** — time that should be excluded from hop calculations.
- **Anomaly** — choose skipped station, closed station, signal/GPS loss, disruption, or other.

Other route controls:

- The sticky route header shows the current route, starting/current station, and destination. Correct **At / start** there after a route change or resume so expected-station progression remains aligned.
- **Camera** attaches a photo to the most recent nondeleted station arrival. The original photo, app GPS, and available embedded EXIF GPS are stored separately.
- Change **Capturing at** between On train, Platform, and Exit before the next observation. Route GPS recorded on a moving train is never treated as a station centre.
- Tap any running-log row to correct its station name or note.
- **Undo** removes only the latest action. The row is retained as an audit tombstone in exports.
- **End** sets the session end time. All events have already been saved.

The “You appear to be at…” banner is only a suggestion. Confirm it for the next STATION prompt, dismiss it, or type a different observed name. Your typed observation wins. When naming or correcting an arrival, also record whether the name/code was seen directly or came only from the route reference; a contradictory reference label remains in the export instead of being silently overwritten.

## Complete a station survey

- [ ] Tap **Station Survey**, choose a route and station, and start the session.
- [ ] Confirm the prefilled station name/code and mark whether its identity was seen directly or is reference-only.
- [ ] Set **Capturing at** and evidence to **Seen now**, **Reference only**, or **Not observed**.
- [ ] Add separate GPS samples at the platform, concourse, or entrance/exit when useful. Do not average them in the field app.
- [ ] For frequency sampling, choose the train destination and tap **Train arrived now** for each comparable observed train.
- [ ] Tap all observed line chips.
- [ ] Tap platform type and operational status.
- [ ] Add each interchange. Record both physical endpoints, destination line, paid/unpaid transfer, movement used, cover, conditions, and the path taken.
- [ ] Use **Start walk** and **Stop** while walking the transfer. The running start time survives refresh/backgrounding.
- [ ] Add exits and what each one leads to.
- [ ] Tap every observed facility chip and record condition notes.
- [ ] Record lift operation, level boarding, and platform-gap notes.
- [ ] Add gate type and first/last-train information where directly observed.
- [ ] Add station photos if useful.

The checklist autosaves. The header changes from **Saving…** to **Saved** after persistence succeeds.

- **Complete survey** saves the checklist and ends this station session.
- **Complete and survey another** saves it, ends that session, and opens the start dialog for the next station survey.
- **End station session** preserves an incomplete checklist in exports.

## Understand the GPS pill

- `GPS ±24m` — recent position available; the number is the browser-reported 95% confidence radius, not distance to the station.
- `Finding GPS position` — record will use null GPS if no fix arrives.
- `Using an older GPS fix` — coordinates exist but may be stale.
- `GPS permission denied`, `unavailable`, `timed out`, or `not supported` — capture continues with a status flag.

Never wait for GPS before tapping an observed event. Timing truth is more important, and the app never blocks capture for location.

## Recover after a close or crash

- [ ] Reopen the app.
- [ ] Tap **Resume** in the unfinished-session banner.
- [ ] Check the latest log entry or survey draft.
- [ ] If a STATION row says “Name pending,” tap it and supply the name.
- [ ] Continue collecting.

Capture records are committed one event at a time. A late GPS fix is appended as another raw GPS sample; it does not erase the initial snapshot.

## Export data

- [ ] From Home, tap **Export or restore data**.
- [ ] Review points captured, GPS percentage, wide/reference-only GPS count, and anomaly count.
- [ ] Choose a session and tap **Share selected session**, or tap **Share all data**.
- [ ] Save all offered CSV files and the combined JSON.
- [ ] If no share sheet appears, use the displayed download links.

The combined JSON is the lossless backup and includes photo data. Keep it even when analysis uses CSV.

## Restore a backup

- [ ] Open **Export & Restore**.
- [ ] Tap **Choose combined JSON**.
- [ ] Select a file created by this app.
- [ ] Confirm the record count.

Restore merges by record ID. The newer matching record wins, append-only GPS, arrival, photo, interchange, exit, and walk-sample evidence is combined, deleted local records stay deleted, and unrelated local sessions remain. Do not import the supplied `photo-analysis-master.csv`—it is field provenance, not an app backup.

## End-of-day checklist

- [ ] End or intentionally leave each session resumable.
- [ ] Export **all data**.
- [ ] Verify the combined JSON exists in Files/email/AirDrop destination.
- [ ] Keep a second copy before clearing browser data.
- [ ] Note any station suggestions that were missing or wrong for a later seed update.

## Current reference-data limits

The ordered reference covers six Rapid Rail MRT/LRT routes, KL Monorail, two Klang Valley KTM Komuter routes, KLIA Ekspres, and KLIA Transit. It is a selection aid generated from official feeds plus the private transit-planner catalog—not field truth. Bus/BRT is excluded. The older 52-station seed remains a supplemental alias/provenance source. A missing or incorrect station can always be typed; nearest-station suggestions use only the ordered rail reference coordinates.
