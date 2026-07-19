# Transit Field Data Collector — Field Guide

## Before leaving

- [ ] Open the deployed app once with internet access.
- [ ] Add/install it on the phone home screen.
- [ ] Turn on location access if you want GPS. Capture still works when it is denied.
- [ ] Check that the GPS pill says `GPS ✓`, or note its nonblocking warning.
- [ ] Make one practice session and export it.
- [ ] Confirm the share sheet or download links work on this phone.
- [ ] Charge the phone and leave enough storage for photos.
- [ ] Test one reload in airplane mode.

All records and photos stay in this browser’s local storage until exported. Clearing site data or deleting the installed web app may remove them, so export at the end of each field period.

## Start a route

- [ ] Tap **Route Collection**.
- [ ] Pick the line.
- [ ] Enter the direction, such as “Putrajaya Sentral bound.”
- [ ] Add weather/session notes if useful.
- [ ] Tap **Start and save**.

An unfinished session appears on Home after a refresh, crash, or accidental close. Tap **Resume** to continue.

## Capture a route

- [ ] Select **Empty**, **OK**, or **Packed** before the next arrival if crowding matters. Tap the selected value again to clear it.
- [ ] Tap the large **STATION** button at the instant of arrival.
- [ ] The timestamp is already safe when the name screen appears.
- [ ] Choose a recent/bundled suggestion or type the observed name exactly.
- [ ] Tap **Save name**. Choose **Later** when movement makes naming unsafe; tap that log row later to finish it.

Use the smaller event buttons as observed:

- **Doors Open** — doors begin opening.
- **Doors Closed** — doors finish closing.
- **Transfer Start / Transfer End** — start/end of an interchange walk.
- **Pause / Resume** — time that should be excluded from hop calculations.
- **Anomaly** — choose skipped station, closed station, signal/GPS loss, disruption, or other.

Other route controls:

- **Camera** attaches a photo to the most recent nondeleted station arrival. The original photo, app GPS, and available embedded EXIF GPS are stored separately.
- Tap any running-log row to correct its station name or note.
- **Undo** removes only the latest action. The row is retained as an audit tombstone in exports.
- **End** sets the session end time. All events have already been saved.

The “You appear to be at…” banner is only a suggestion. Confirm it for the next STATION prompt, dismiss it, or type a different observed name. Your typed observation wins.

## Complete a station survey

- [ ] Tap **Station Survey** and start a station session.
- [ ] Enter the station name and optional code.
- [ ] Tap all observed line chips.
- [ ] Tap platform type and operational status.
- [ ] Add each interchange. Record destination line, paid/unpaid transfer, cover, and notes.
- [ ] Use **Start walk** and **Stop** while walking the transfer. The running start time survives refresh/backgrounding.
- [ ] Add exits and what each one leads to.
- [ ] Tap every observed facility chip and record condition notes.
- [ ] Record lift operation, level boarding, and platform-gap notes.
- [ ] Add feeder buses, gate type, and first/last-train information.
- [ ] Add station photos if useful.

The checklist autosaves. The header changes from **Saving…** to **Saved** after persistence succeeds.

- **Complete survey** saves the checklist and ends this station session.
- **Complete and survey another** saves it and opens a fresh checklist in the same session.
- **End station session** preserves an incomplete checklist in exports.

## Understand the GPS pill

- `GPS ✓` — recent position available.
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

Capture records are committed one event at a time. A late GPS fix may update a saved row after its first appearance.

## Export data

- [ ] From Home, tap **Export or restore data**.
- [ ] Review points captured, GPS percentage, and anomaly count.
- [ ] Choose a session and tap **Share selected session**, or tap **Share all data**.
- [ ] Save all offered CSV files and the combined JSON.
- [ ] If no share sheet appears, use the displayed download links.

The combined JSON is the lossless backup and includes photo data. Keep it even when analysis uses CSV.

## Restore a backup

- [ ] Open **Export & Restore**.
- [ ] Tap **Choose combined JSON**.
- [ ] Select a file created by this app.
- [ ] Confirm the record count.

Restore merges by record ID. Existing matching rows are updated; unrelated local sessions remain. Do not import the supplied `photo-analysis-master.csv`—it is field provenance, not an app backup.

## End-of-day checklist

- [ ] End or intentionally leave each session resumable.
- [ ] Export **all data**.
- [ ] Verify the combined JSON exists in Files/email/AirDrop destination.
- [ ] Keep a second copy before clearing browser data.
- [ ] Note any station suggestions that were missing or wrong for a later seed update.

## Current reference-data limits

The bundled seed currently covers 52 supplied stations on PY, KG, SA, and KTM references. Some coordinates and codes are missing or awaiting verification. A missing station can always be typed; stations without coordinates are searchable but never used for nearest-station suggestions.
