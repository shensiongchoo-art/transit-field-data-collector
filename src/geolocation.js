const DEFAULT_OPTIONS = Object.freeze({
  enableHighAccuracy: true,
  maximumAge: 15_000,
  timeout: 10_000,
});

export const LOCATION_PROVENANCE = Object.freeze({
  location_source: "browser_geolocation",
  location_provider: "not_exposed",
  high_accuracy_requested: true,
});

export function locationAccuracyBand(accuracy) {
  if (!Number.isFinite(accuracy)) return "unknown";
  if (accuracy <= 50) return "narrow";
  if (accuracy <= 200) return "wide";
  return "very-wide";
}

const STATUS_MESSAGES = Object.freeze({
  ok: "Location ready",
  stale: "Using an older location fix",
  acquiring: "Finding location",
  denied: "Location permission denied",
  unavailable: "Location unavailable",
  timeout: "Location request timed out",
  unsupported: "Location is not supported",
  error: "Location error",
});

function statusFromError(error) {
  if (!error) return "error";
  if (error.code === 1) return "denied";
  if (error.code === 2) return "unavailable";
  if (error.code === 3) return "timeout";
  return "error";
}

function toFix(position) {
  return {
    lat: position.coords.latitude,
    long: position.coords.longitude,
    gps_accuracy_m: Number.isFinite(position.coords.accuracy)
      ? position.coords.accuracy
      : null,
    captured_at: new Date(position.timestamp || Date.now()).toISOString(),
    captured_at_ms: position.timestamp || Date.now(),
  };
}

export class GeolocationTracker {
  constructor({ geolocation = globalThis.navigator?.geolocation, onChange = () => {} } = {}) {
    this.geolocation = geolocation;
    this.onChange = onChange;
    this.status = geolocation ? "acquiring" : "unsupported";
    this.lastFix = null;
    this.watchId = null;
  }

  describeStatus(status = this.status) {
    return STATUS_MESSAGES[status] || STATUS_MESSAGES.error;
  }

  emit() {
    this.onChange({
      status: this.status,
      message: this.describeStatus(),
      lastFix: this.lastFix ? { ...this.lastFix } : null,
    });
  }

  async start() {
    if (!this.geolocation) {
      this.status = "unsupported";
      this.emit();
      return;
    }

    if (globalThis.navigator?.permissions?.query) {
      try {
        const permission = await globalThis.navigator.permissions.query({ name: "geolocation" });
        if (permission.state === "denied") this.status = "denied";
        permission.onchange = () => {
          if (permission.state === "denied") {
            this.status = "denied";
            this.emit();
          } else if (!this.lastFix) {
            this.status = "acquiring";
            this.emit();
          }
        };
      } catch {
        // Safari and older browsers may not expose geolocation permissions.
      }
    }

    if (this.watchId !== null) return;
    this.emit();
    this.watchId = this.geolocation.watchPosition(
      (position) => {
        this.lastFix = toFix(position);
        this.status = "ok";
        this.emit();
      },
      (error) => {
        this.status = statusFromError(error);
        this.emit();
      },
      DEFAULT_OPTIONS,
    );
  }

  stop() {
    if (this.watchId !== null && this.geolocation) {
      this.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  snapshot(timestamp = new Date().toISOString(), { maxFixAgeMs = 30_000 } = {}) {
    if (!this.lastFix) {
      return {
        timestamp,
        ...LOCATION_PROVENANCE,
        lat: null,
        long: null,
        gps_accuracy_m: null,
        gps_status: this.status === "ok" ? "acquiring" : this.status,
      };
    }

    const ageMs = Math.max(0, Date.now() - this.lastFix.captured_at_ms);
    return {
      timestamp,
      ...LOCATION_PROVENANCE,
      lat: this.lastFix.lat,
      long: this.lastFix.long,
      gps_accuracy_m: this.lastFix.gps_accuracy_m,
      gps_status: ageMs <= maxFixAgeMs ? "ok" : "stale",
    };
  }

  requestFreshFix({ timeout = DEFAULT_OPTIONS.timeout } = {}) {
    if (!this.geolocation) {
      return Promise.resolve({
        ...LOCATION_PROVENANCE,
        lat: null,
        long: null,
        gps_accuracy_m: null,
        gps_status: "unsupported",
      });
    }

    return new Promise((resolve) => {
      this.geolocation.getCurrentPosition(
        (position) => {
          this.lastFix = toFix(position);
          this.status = "ok";
          this.emit();
          resolve({
            ...LOCATION_PROVENANCE,
            lat: this.lastFix.lat,
            long: this.lastFix.long,
            gps_accuracy_m: this.lastFix.gps_accuracy_m,
            gps_status: "ok",
          });
        },
        (error) => {
          this.status = statusFromError(error);
          this.emit();
          resolve({
            ...LOCATION_PROVENANCE,
            lat: null,
            long: null,
            gps_accuracy_m: null,
            gps_status: this.status,
          });
        },
        { ...DEFAULT_OPTIONS, maximumAge: 0, timeout },
      );
    });
  }
}

export function createGeolocationTracker(options) {
  return new GeolocationTracker(options);
}
