# Transit Field Data Collector

Mobile-first, offline-first PWA for recording transit ground truth in the Klang Valley: station arrivals, hop and dwell times, interchange walks, facilities, anomalies, crowding, browser location, and photos.

## Live app

**[Open Transit Field Data Collector](https://shensiongchoo-art.github.io/transit-field-data-collector/)**

Open the site once while online, then install it or add it to your phone’s home screen. All capture data remains in IndexedDB on that browser/device until exported.

## Features

- Immediate one-tap route-event persistence before station naming.
- Offline session recovery plus permanent removal of unwanted unfinished sessions, with no account or backend.
- Nonblocking browser location with reported radius, freshness, and explicit provider-unknown provenance.
- Route collection, station surveys, photos, EXIF GPS, anomalies, and walk timers.
- Compact default-collapsed survey cards with tap-friendly contextual help and examples.
- In-app preview of captured sessions, observations, surveys, photos, and location details without exporting.
- CSV files for each table plus lossless combined JSON export and restore.
- Installable PWA for static hosting.

## Local development

Requires Node.js 20 or later for the local helper commands. The deployed app has no runtime dependencies.

```bash
npm run serve
```

Then open `http://127.0.0.1:4173`.

Run validation with:

```bash
npm run check
```

See [setup.md](setup.md) for architecture, schemas, deployment, and extension details. See [user-guide.md](user-guide.md) for the field checklist, and [FIELD-METHODOLOGY.md](FIELD-METHODOLOGY.md) for observation confidence, GPS interpretation, frequency sampling, and walking-time conventions.
