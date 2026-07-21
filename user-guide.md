# Transit Field Data Collector — Field Guide

## Before leaving

- [ ] Open the deployed app once with internet access.
- [ ] Add/install it on the phone home screen.
- [ ] Turn on location access if you want coordinates. Capture still works when it is denied.
- [ ] Check that the Location pill shows a reported radius, such as `Location 24m`, or note its nonblocking warning.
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

An unfinished session appears on Home after a refresh, crash, or accidental close. Tap **Resume** to continue. Tap **Remove** only when you want to permanently delete that session, all its observations, and all its photo blobs from this device. Removal cannot be undone unless you already have an exported JSON backup.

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
- **Anomaly** — choose skipped station, closed station, signal/location loss, disruption, or other.

Other route controls:

- **Running log** starts collapsed to leave more room for capture. Tap its header to review or edit saved events; the point count updates while it is closed.
- The sticky route header shows the current route, starting/current station, and destination. Correct **At / start** there after a route change or resume so expected-station progression remains aligned.
- **Camera** attaches a photo to the most recent nondeleted station arrival. The original photo, app location, and available embedded EXIF coordinates are stored separately.
- Change **Capturing at** between On train, Platform, and Exit before the next observation. Route location recorded on a moving train is never treated as a station centre.
- Tap any running-log row to correct its station name or note.
- **Undo** removes only the latest action. The row is retained as an audit tombstone in exports.
- **End** sets the session end time. All events have already been saved.

The “You appear to be at…” banner is only a suggestion. Confirm it for the next STATION prompt, dismiss it, or type a different observed name. Your typed observation wins. When naming or correcting an arrival, also record whether the name/code was seen directly or came only from the route reference; a contradictory reference label remains in the export instead of being silently overwritten.

## Complete a station survey

- [ ] Tap **Station Survey**, choose a route and station, and start the session.
- [ ] Survey sections start collapsed. Read the saved-value summary, tap a section heading to open it, and tap any **?** for a plain-language purpose and example.
- [ ] Confirm the prefilled station name/code and mark whether its identity was seen directly or is reference-only.
- [ ] Set **Capturing at** and evidence to **Seen now**, **Reference only**, or **Not observed**.
- [ ] Add separate Location samples at the platform, concourse, or entrance/exit when useful. Do not average them in the field app.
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

The checklist autosaves. The header changes from **Saving…** to **Saved** after persistence succeeds. Open sections and help disclosures stay open while the form rerenders; they reset for the next station. A resumed walk timer automatically opens **Interchanges** so it is not hidden.

**Not checked** means missing entries are still unknown. Select **Area checked** or **Checklist completed** only after deliberately inspecting the relevant area or the full list. Adding one interchange, exit, or facility does not mark the area complete.

For interchange paths, **Inside paid area** means no fare-gate exit/re-entry; **Exit and re-enter** means the route crosses a public/unpaid area. **Fully sheltered path** asks whether the entire recorded walk is protected by a continuous roof or building—any meaningful open-air segment is **No**.

For platform status, **Closed** means the station is not serving passengers; **Pass-through only** means trains traverse it without passenger boarding; **Unknown** means the status was not verified. **At grade** is approximately surrounding ground level, while **Half-sunken** is below surrounding ground in an open or partly covered cutting rather than a fully enclosed underground station.

- **Complete survey** saves the checklist and ends this station session.
- **Complete and survey another** saves it, ends that session, and opens the start dialog for the next station survey.
- **End station session** preserves an incomplete checklist in exports.

## Understand the Location pill

- `Location 24m` — a recent position with a browser/OS-reported 24 metre horizontal 95% confidence radius. Smaller is better; it is not distance to the station.
- `Location 86m wide` — coordinates exist, but the reported radius is wide and the app treats the sample as reference only.
- `Location stale` — coordinates exist, but the watched fix is older than 30 seconds.
- `Location permission denied`, `unavailable`, `timed out`, or `not supported` — capture continues with a status flag.

Tap the pill for the current radius, fix age, and source explanation. The web browser does **not** expose whether the position came from GNSS satellites, Wi-Fi, mobile networks, sensors, or a fused combination. The app requests high accuracy, but that is a hint rather than proof of satellite use. Wi-Fi/data-assisted positioning is not automatically inaccurate: it can improve speed and indoor/urban positioning, while a network-only result can also be very coarse. Judge the actual reported radius, freshness, capture context, and repeated samples instead of guessing the provider.

The field bands are: narrow at 50 m or less, wide at 51–200 m, and very wide above 200 m. Wide, very wide, stale, and unknown-radius samples remain reference only. Never wait for location before tapping an observed event; timing truth is more important.

## Recover after a close or crash

- [ ] Reopen the app.
- [ ] Tap **Resume** in the unfinished-session banner.
- [ ] Check the latest log entry or survey draft.
- [ ] If a STATION row says “Name pending,” tap it and supply the name.
- [ ] Continue collecting.

Capture records are committed one event at a time. A late location fix is appended as another raw location sample; it does not erase the initial snapshot.

To discard a mistaken unfinished session, tap **Remove** beside it on Home and confirm the permanent warning. The app removes the parent session, route/bus observations, survey drafts, and photos together. Completed sessions are protected from this Home action.

## Preview captured data

- [ ] From Home, tap **Review or export data**.
- [ ] Stay on the **Preview** tab.
- [ ] Choose **All sessions** or one session.
- [ ] Open a session to inspect its route events or station surveys, photos, and recorded Location radius/status/time details.

Preview reads the saved records directly from this device. It does not generate, share, or download an export.

## Export data

- [ ] From Home, tap **Review or export data** and select **Export & Restore**.
- [ ] Review points captured, coordinate percentage, wide/unknown Location count, and anomaly count.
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
