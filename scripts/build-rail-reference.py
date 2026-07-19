#!/usr/bin/env python3
"""Build the collector's ordered rail reference from official GTFS feeds.

The generated file is navigation/reference data only. Field observations remain
independent records and are never replaced by this catalog.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
import shlex
import zipfile
from collections import defaultdict
from datetime import date
from pathlib import Path


GENERATOR_VERSION = "1.1.0"
GENERATOR_PATH = "scripts/build-rail-reference.py"


ROUTE_SPECS = {
    ("prasarana", "AG"): ("rapid-kl-ag", "AG", "LRT Ampang Line", "LRT"),
    ("prasarana", "KJ"): ("rapid-kl-kj", "KJ", "LRT Kelana Jaya Line", "LRT"),
    ("prasarana", "PH"): ("rapid-kl-sp", "SP", "LRT Sri Petaling Line", "LRT"),
    ("prasarana", "KGL"): ("rapid-kl-kg", "KG", "MRT Kajang Line", "MRT"),
    ("prasarana", "PYL"): ("rapid-kl-py", "PY", "MRT Putrajaya Line", "MRT"),
    ("prasarana", "SA"): ("rapid-kl-sa", "SA", "LRT Shah Alam Line", "LRT"),
    ("prasarana", "MR"): ("rapid-kl-mr", "MR", "KL Monorail Line", "Monorail"),
    ("ktmb", "KC05_KB18"): ("ktm-seremban", "KTM-SEREMBAN", "KTM Komuter Seremban Line", "KTM Komuter"),
    ("ktmb", "KA15_KD19"): ("ktm-port-klang", "KTM-PORT-KLANG", "KTM Komuter Port Klang Line", "KTM Komuter"),
}

OPERATORS = {
    "rapid-kl": {"id": "rapid-kl", "name": "Rapid Rail", "group": "MRT / LRT"},
    "ktmb": {"id": "ktmb", "name": "Keretapi Tanah Melayu Berhad (KTMB)", "group": "KTM Komuter"},
    "erl": {"id": "erl", "name": "Express Rail Link (ERL)", "group": "KLIA rail"},
}

SOURCE_URLS = {
    "prasarana": "https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl",
    "ktmb": "https://api.data.gov.my/gtfs-static/ktmb",
    "erl": "https://www.kliaekspres.com/products-fares/klia-transit/",
}

PREFERRED_STATION_NAMES = {
    "bandartaseks": "Bandar Tasik Selatan",
    "kgdatukharun": "Kampung Datuk Harun",
    "klsentralktm": "KL Sentral",
    "klsentralredone": "KL Sentral",
    "midvalley": "Mid Valley",
    "pelklangs": "Pelabuhan Klang",
    "pulausebangtampin": "Pulau Sebang/Tampin",
    "putrajayasentralmrt": "Putrajaya Sentral",
    "seksyen7": "Seksyen 7 Shah Alam",
    "ukm": "UKM",
}

ACRONYM_REPLACEMENTS = {
    "Cbp": "CBP", "Ioi": "IOI", "Klcc": "KLCC", "Pwtc": "PWTC", "Sa": "SA", "Ss": "SS",
    "Ukm": "UKM", "Upm": "UPM", "Usj": "USJ", "Uob": "UOB",
    "Uitm": "UiTM",
}


def rows(feed: zipfile.ZipFile, filename: str):
    with feed.open(filename) as source:
        yield from csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig"))


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (value or "").casefold())


def fallback_name(value: str) -> str:
    value = re.sub(r"\s+", " ", value.strip())
    if not value.isupper():
        return value
    words = value.title().split()
    acronyms = {"Kl": "KL", "Klia": "KLIA", "Ttdi": "TTDI", "Mrt": "MRT", "Lrt": "LRT", "Ktm": "KTM"}
    return " ".join(acronyms.get(word, word) for word in words)


def load_catalog(path: Path | None, revision: str | None = None):
    alias_map: dict[str, list[dict]] = defaultdict(list)
    if not path:
        return alias_map, None
    document = json.loads(path.read_text(encoding="utf-8"))
    for entry in document.get("entries", []):
        names = [entry.get("canonical_name"), entry.get("display_name"), *entry.get("aliases", [])]
        for name in names:
            if name:
                alias_map[key(name)].append(entry)
    return alias_map, {
        "input_file": path.name,
        "sha256": file_sha256(path),
        "revision": revision,
        "generated_at": document.get("generated_at"),
        "source_build_dir": document.get("source_build_dir"),
    }


def catalog_match(raw_name: str, lat: float | None, lon: float | None, alias_map):
    candidates = alias_map.get(key(raw_name), [])
    if not candidates:
        return None
    def rank(entry):
        distance = 999.0
        if lat is not None and lon is not None and entry.get("lat") is not None and entry.get("lon") is not None:
            distance = abs(lat - float(entry["lat"])) + abs(lon - float(entry["lon"]))
        synthetic_bonus = 1 if entry.get("source_type") == "synthetic_interchange" else 0
        return (distance, -synthetic_bonus, -int(entry.get("priority") or 0))
    return min(candidates, key=rank)


def station_record(row: dict, alias_map):
    raw_name = row["stop_name"].strip()
    lat = float(row["stop_lat"]) if row.get("stop_lat") else None
    lon = float(row["stop_lon"]) if row.get("stop_lon") else None
    match = catalog_match(raw_name, lat, lon, alias_map)
    # Official GTFS is the display-name source. Planner catalog names are
    # retained as aliases only because some contain internal/enriched labels.
    canonical = fallback_name(raw_name)
    canonical = PREFERRED_STATION_NAMES.get(key(canonical), canonical)
    canonical = " ".join(ACRONYM_REPLACEMENTS.get(word, word) for word in canonical.split())
    aliases = []
    if raw_name.casefold() != canonical.casefold():
        aliases.append(raw_name)
    if match:
        aliases.extend([match.get("canonical_name"), match.get("display_name"), *match.get("aliases", [])])
    aliases = list(dict.fromkeys(alias for alias in aliases if alias and alias.casefold() != canonical.casefold()))
    return {
        "id": row["stop_id"],
        "name": canonical,
        "code": row["stop_id"],
        "lat": lat,
        "long": lon,
        "aliases": aliases,
    }


def representative_directions(feed_path: Path, agency: str, wanted_route_ids: set[str], alias_map):
    with zipfile.ZipFile(feed_path) as feed:
        route_rows = {row["route_id"]: row for row in rows(feed, "routes.txt")}
        stop_rows = {row["stop_id"]: row for row in rows(feed, "stops.txt")}
        trips = [row for row in rows(feed, "trips.txt") if row["route_id"] in wanted_route_ids]
        trip_meta = {row["trip_id"]: row for row in trips}
        stop_times: dict[str, list[dict]] = defaultdict(list)
        for row in rows(feed, "stop_times.txt"):
            if row["trip_id"] in trip_meta:
                stop_times[row["trip_id"]].append(row)

    best: dict[tuple[str, str], tuple[dict, list[dict]]] = {}
    for trip_id, meta in trip_meta.items():
        sequence = sorted(stop_times.get(trip_id, []), key=lambda item: int(item["stop_sequence"]))
        if not sequence:
            continue
        deduped = []
        for item in sequence:
            if not deduped or deduped[-1]["stop_id"] != item["stop_id"]:
                deduped.append(item)
        group = (meta["route_id"], str(meta.get("direction_id") or "0"))
        if group not in best or len(deduped) > len(best[group][1]):
            best[group] = (meta, deduped)

    result: dict[str, list[dict]] = defaultdict(list)
    for (route_id, direction_id), (meta, sequence) in sorted(best.items()):
        stations = [station_record(stop_rows[item["stop_id"]], alias_map) for item in sequence]
        headsign = (meta.get("trip_headsign") or "").strip()
        if not headsign:
            headsign = f"{stations[0]['name']} to {stations[-1]['name']}"
        result[route_id].append({"id": direction_id, "headsign": headsign, "stations": stations})

    routes = []
    operator_id = "rapid-kl" if agency == "prasarana" else "ktmb"
    for route_id in wanted_route_ids:
        app_id, line_code, name, mode = ROUTE_SPECS[(agency, route_id)]
        source = route_rows[route_id]
        directions = sorted(result[route_id], key=lambda item: item["id"])
        routes.append({
            "id": app_id,
            "line_code": line_code,
            "name": name,
            "operator_id": operator_id,
            "mode": mode,
            "color": f"#{source.get('route_color') or '0f766e'}",
            "source_route_id": route_id,
            "source_url": SOURCE_URLS[agency],
            "directions": directions,
        })
    return routes


def erl_station(name: str, aliases: list[str], alias_map):
    match = None
    for candidate in [name, *aliases]:
        options = [item for item in alias_map.get(key(candidate), []) if item.get("operator") in {"ERL", "Multiple operators"}]
        if options:
            match = max(options, key=lambda item: int(item.get("priority") or 0))
            break
    return {
        "id": f"erl-{key(name)}",
        "name": name,
        "code": None,
        "lat": float(match["lat"]) if match and match.get("lat") is not None else None,
        "long": float(match["lon"]) if match and match.get("lon") is not None else None,
        "aliases": list(dict.fromkeys(aliases + (match.get("aliases", []) if match else []))),
    }


def erl_routes(alias_map):
    # ERL does not publish a GTFS file at the recorded source URL. This ordered
    # list is maintained explicitly from the official product page. Coordinates
    # and enriched aliases are supplied by the optional planner catalog; without
    # it the ERL stations deliberately retain null coordinates.
    names = [
        ("KL Sentral", ["KL Sentral ERL"]),
        ("Bandar Tasik Selatan", ["Bandar Tasik Selatan ERL"]),
        ("Putrajaya & Cyberjaya", ["Putrajaya Sentral", "Putrajaya Sentral ERL Platform"]),
        ("Salak Tinggi", ["Salak Tinggi ERL"]),
        ("KLIA T1", ["KLIA Terminal 1"]),
        ("KLIA T2", ["KLIA2", "KLIA Terminal 2"]),
    ]
    transit = [erl_station(name, aliases, alias_map) for name, aliases in names]
    express = [transit[0], transit[-2], transit[-1]]

    def route(route_id, code, name, sequence, color):
        reverse = list(reversed(sequence))
        return {
            "id": route_id,
            "line_code": code,
            "name": name,
            "operator_id": "erl",
            "mode": "Airport rail",
            "color": color,
            "source_route_id": None,
            "source_url": SOURCE_URLS["erl"],
            "directions": [
                {"id": "0", "headsign": f"Towards {sequence[-1]['name']}", "stations": sequence},
                {"id": "1", "headsign": f"Towards {reverse[-1]['name']}", "stations": reverse},
            ],
        }
    return [
        route("erl-klia-ekspres", "KLIA-EKSPRES", "KLIA Ekspres", express, "#7b2d8e"),
        route("erl-klia-transit", "KLIA-TRANSIT", "KLIA Transit", transit, "#1677b8"),
    ]


def build_regeneration_command(args) -> str:
    command = [
        "python3",
        GENERATOR_PATH,
        "--prasarana", str(args.prasarana),
        "--ktmb", str(args.ktmb),
    ]
    if args.planner_catalog:
        command.extend(["--planner-catalog", str(args.planner_catalog)])
    if args.planner_revision:
        command.extend(["--planner-revision", args.planner_revision])
    command.extend([
        "--retrieved", args.retrieved,
        "--generated-on", args.generated_on,
        "--output", str(args.output),
    ])
    return shlex.join(command)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--prasarana", required=True, type=Path)
    parser.add_argument("--ktmb", required=True, type=Path)
    parser.add_argument("--planner-catalog", type=Path)
    parser.add_argument("--planner-revision")
    parser.add_argument("--retrieved", default=date.today().isoformat())
    parser.add_argument("--generated-on", default=date.today().isoformat())
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.planner_revision and not args.planner_catalog:
        parser.error("--planner-revision requires --planner-catalog")

    alias_map, planner_meta = load_catalog(args.planner_catalog, args.planner_revision)
    routes = representative_directions(args.prasarana, "prasarana", {"AG", "KJ", "PH", "KGL", "PYL", "SA", "MR"}, alias_map)
    routes += representative_directions(args.ktmb, "ktmb", {"KC05_KB18", "KA15_KD19"}, alias_map)
    routes += erl_routes(alias_map)
    order = {spec[0]: index for index, spec in enumerate(ROUTE_SPECS.values())}
    order.update({"erl-klia-ekspres": len(order), "erl-klia-transit": len(order) + 1})
    routes.sort(key=lambda item: order[item["id"]])

    document = {
        "meta": {
            "version": args.retrieved,
            "generated_on": args.generated_on,
            "purpose": "Route and station selection reference; not field truth",
            "scope": "Klang Valley MRT, LRT, Monorail, KTM Komuter, KLIA Ekspres and KLIA Transit; buses excluded",
            "generator": {
                "script": GENERATOR_PATH,
                "version": GENERATOR_VERSION,
                "sha256": file_sha256(Path(__file__)),
            },
            "regeneration_command": build_regeneration_command(args),
            "sources": [
                {
                    "operator_id": "rapid-kl",
                    "url": SOURCE_URLS["prasarana"],
                    "retrieved": args.retrieved,
                    "input_file": args.prasarana.name,
                    "sha256": file_sha256(args.prasarana),
                },
                {
                    "operator_id": "ktmb",
                    "url": SOURCE_URLS["ktmb"],
                    "retrieved": args.retrieved,
                    "input_file": args.ktmb.name,
                    "sha256": file_sha256(args.ktmb),
                },
                {
                    "operator_id": "erl",
                    "url": SOURCE_URLS["erl"],
                    "retrieved": args.retrieved,
                    "method": "Station order is maintained explicitly in the generator; the linked page is not parsed.",
                },
            ],
            "planner_catalog": planner_meta,
            "limitations": [
                "ERL station order is hard-coded from the official product page because no ERL GTFS input is used.",
                "ERL coordinates and enriched aliases come from the optional planner catalog; without it ERL coordinates are null.",
            ],
        },
        "operators": list(OPERATORS.values()),
        "routes": routes,
    }
    args.output.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
