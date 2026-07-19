/**
 * Browser-safe helpers for the bundled Klang Valley station reference data.
 *
 * The normalized station objects retain every source field. Derived fields are
 * additive so callers can use them for autocomplete without losing provenance.
 */

const EARTH_RADIUS_METRES = 6_371_000;

const CANONICAL_ALIAS_GROUPS = Object.freeze({
  "TTDI (Taman Tun Dr Ismail)": Object.freeze([
    "TTDI",
    "Taman Tun Dr Ismail",
    "Taman Tun Dr. Ismail",
  ]),
});

const SEARCH_ALIAS_GROUPS = Object.freeze({
  ...CANONICAL_ALIAS_GROUPS,
  "Kepong Sentral": Object.freeze([
    "Kepong Sentral KTM",
    "KTM Kepong Sentral",
    "KTM Komuter Kepong Sentral",
  ]),
});

function cleanText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

function searchableText(value) {
  return cleanText(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-MY");
}

const ALIAS_TO_CANONICAL = new Map();
for (const [canonicalName, aliases] of Object.entries(CANONICAL_ALIAS_GROUPS)) {
  ALIAS_TO_CANONICAL.set(searchableText(canonicalName), canonicalName);
  for (const alias of aliases) {
    ALIAS_TO_CANONICAL.set(searchableText(alias), canonicalName);
  }
}

function uniqueText(values) {
  const result = [];
  const seen = new Set();

  for (const value of values) {
    const cleaned = cleanText(value);
    const key = searchableText(cleaned);
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

function finiteCoordinate(value, minimum, maximum) {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number >= minimum && number <= maximum
    ? number
    : null;
}

function latitudeOf(station) {
  return finiteCoordinate(station?.lat ?? station?.latitude, -90, 90);
}

function longitudeOf(station) {
  return finiteCoordinate(
    station?.long ?? station?.lon ?? station?.longitude,
    -180,
    180,
  );
}

/** Known spelling and field-log aliases, grouped under their seed name. */
export const STATION_ALIASES = SEARCH_ALIAS_GROUPS;

/**
 * Return a known canonical station name, or a whitespace-cleaned typed value.
 * Unknown text is deliberately retained because the collector's truth wins.
 */
export function canonicalizeStationName(name) {
  const cleaned = cleanText(name);
  return ALIAS_TO_CANONICAL.get(searchableText(cleaned)) ?? cleaned;
}

/** Normalize one seed entry into a non-mutating, autocomplete-ready object. */
export function normalizeStation(station) {
  if (!station || typeof station !== "object" || Array.isArray(station)) {
    throw new TypeError("Station must be an object");
  }

  const originalName = cleanText(station.name);
  if (!originalName) throw new TypeError("Station must have a name");

  const canonicalName = canonicalizeStationName(originalName);
  const codes = station.codes && typeof station.codes === "object"
    ? { ...station.codes }
    : {};
  const lines = Array.isArray(station.lines)
    ? uniqueText(station.lines)
    : [];
  const codeList = uniqueText(Object.values(codes));
  const knownAliases = SEARCH_ALIAS_GROUPS[canonicalName] ?? [];
  const aliases = uniqueText([
    canonicalName,
    originalName,
    ...(Array.isArray(station.aliases) ? station.aliases : []),
    ...knownAliases,
  ]).filter((alias) => searchableText(alias) !== searchableText(canonicalName));
  const lat = latitudeOf(station);
  const long = longitudeOf(station);
  const searchText = uniqueText([
    canonicalName,
    originalName,
    ...aliases,
    ...codeList,
    ...lines,
  ]).join(" ");

  return {
    ...station,
    // Clone mutable seed collections so normalizing never shares those arrays.
    codes,
    lines,
    originalName,
    canonicalName,
    label: canonicalName,
    value: canonicalName,
    code: codeList[0] ?? null,
    codeList,
    aliases,
    coordinates: lat === null || long === null ? null : { lat, long },
    searchText,
    // Keep a direct provenance pointer in addition to the copied source fields.
    source: station.source ?? station,
  };
}

/** Normalize all station entries without changing their seed order. */
export function normalizeStations(stations) {
  if (!Array.isArray(stations)) {
    throw new TypeError("Stations must be an array");
  }
  return stations.map((station) => normalizeStation(station));
}

function defaultStationsUrl() {
  return new URL("../stations-seed.json", import.meta.url);
}

/** Fetch the complete seed document and normalize only its stations collection. */
export async function loadStationDataset(
  url = defaultStationsUrl(),
  { fetchImpl = globalThis.fetch } = {},
) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A Fetch API implementation is required");
  }

  const response = await fetchImpl(url);
  if (!response?.ok) {
    const status = response?.status ? ` (${response.status})` : "";
    throw new Error(`Unable to load station reference data${status}`);
  }

  const dataset = await response.json();
  if (!dataset || typeof dataset !== "object" || Array.isArray(dataset)) {
    throw new TypeError("Station reference data must be a JSON object");
  }

  return {
    ...dataset,
    stations: normalizeStations(dataset.stations),
  };
}

/** Fetch stations-seed.json and return its normalized stations array. */
export async function loadStations(url, options) {
  const dataset = url === undefined
    ? await loadStationDataset(defaultStationsUrl(), options)
    : await loadStationDataset(url, options);
  return dataset.stations;
}

function recentName(value) {
  if (typeof value === "string") return value;
  return value?.canonicalName ?? value?.station_name ?? value?.stationName ?? value?.name;
}

/**
 * Search normalized or raw stations. Matching recent stations sort first;
 * `recentStationNames` is newest-first and can contain names or captured rows.
 */
export function searchStations(
  stations,
  query = "",
  { recentStationNames = [], limit = 10 } = {},
) {
  if (!Array.isArray(stations)) {
    throw new TypeError("Stations must be an array");
  }

  const normalizedLimit = Number.isFinite(limit)
    ? Math.max(0, Math.trunc(limit))
    : 10;
  if (normalizedLimit === 0) return [];

  const needle = searchableText(query);
  const recency = new Map();
  for (const [index, recent] of recentStationNames.entries()) {
    const key = searchableText(canonicalizeStationName(recentName(recent)));
    if (key && !recency.has(key)) recency.set(key, index);
  }

  return stations
    .map((station, seedIndex) => {
      const item = station?.canonicalName && station?.searchText
        ? station
        : normalizeStation(station);
      const canonicalKey = searchableText(item.canonicalName);
      const nameKey = searchableText(item.originalName ?? item.name);
      const aliasKeys = (item.aliases ?? []).map(searchableText);
      const codeKeys = (item.codeList ?? []).map(searchableText);
      const fullText = searchableText(item.searchText);

      let matchScore = 50;
      if (needle) {
        if (canonicalKey === needle || nameKey === needle) matchScore = 0;
        else if (aliasKeys.includes(needle) || codeKeys.includes(needle)) matchScore = 2;
        else if (canonicalKey.startsWith(needle) || nameKey.startsWith(needle)) matchScore = 10;
        else if (aliasKeys.some((alias) => alias.startsWith(needle))) matchScore = 12;
        else if (codeKeys.some((code) => code.startsWith(needle))) matchScore = 14;
        else if (fullText.includes(needle)) matchScore = 30;
        else return null;
      }

      return {
        item,
        matchScore,
        recentIndex: recency.get(canonicalKey) ?? Number.POSITIVE_INFINITY,
        seedIndex,
      };
    })
    .filter(Boolean)
    .sort((left, right) => {
      const leftIsRecent = Number.isFinite(left.recentIndex);
      const rightIsRecent = Number.isFinite(right.recentIndex);
      if (leftIsRecent !== rightIsRecent) return leftIsRecent ? -1 : 1;
      if (leftIsRecent && left.recentIndex !== right.recentIndex) {
        return left.recentIndex - right.recentIndex;
      }
      if (left.matchScore !== right.matchScore) return left.matchScore - right.matchScore;
      const byName = left.item.canonicalName.localeCompare(
        right.item.canonicalName,
        "en-MY",
        { sensitivity: "base" },
      );
      return byName || left.seedIndex - right.seedIndex;
    })
    .slice(0, normalizedLimit)
    .map(({ item }) => item);
}

/** Haversine great-circle distance in metres. */
export function haversineDistance(lat1, long1, lat2, long2) {
  const firstLat = finiteCoordinate(lat1, -90, 90);
  const firstLong = finiteCoordinate(long1, -180, 180);
  const secondLat = finiteCoordinate(lat2, -90, 90);
  const secondLong = finiteCoordinate(long2, -180, 180);
  if ([firstLat, firstLong, secondLat, secondLong].includes(null)) {
    throw new TypeError("Haversine coordinates must be finite and in range");
  }

  const toRadians = (degrees) => degrees * Math.PI / 180;
  const deltaLat = toRadians(secondLat - firstLat);
  const deltaLong = toRadians(secondLong - firstLong);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(toRadians(firstLat))
      * Math.cos(toRadians(secondLat))
      * Math.sin(deltaLong / 2) ** 2;

  return EARTH_RADIUS_METRES * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Find the closest usable station. Null/invalid station coordinates are ignored.
 * Returns null when the current position is invalid or no station is positioned.
 */
export function nearestStation(stations, lat, long) {
  if (!Array.isArray(stations)) {
    throw new TypeError("Stations must be an array");
  }

  const currentLat = finiteCoordinate(lat, -90, 90);
  const currentLong = finiteCoordinate(long, -180, 180);
  if (currentLat === null || currentLong === null) return null;

  let nearest = null;
  for (const candidate of stations) {
    const item = candidate?.canonicalName && candidate?.searchText
      ? candidate
      : normalizeStation(candidate);
    const stationLat = latitudeOf(item);
    const stationLong = longitudeOf(item);
    if (stationLat === null || stationLong === null) continue;

    const distanceMeters = haversineDistance(
      currentLat,
      currentLong,
      stationLat,
      stationLong,
    );
    if (!nearest || distanceMeters < nearest.distanceMeters) {
      nearest = {
        station: item,
        distanceMeters,
        distance: distanceMeters,
      };
    }
  }

  return nearest;
}
