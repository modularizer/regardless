#!/usr/bin/env python3
"""Make a compact lookup from the EPA BEACH geospatial snapshot (no network)."""
import csv
from pathlib import Path
import sqlite3
import sys

database, output = map(Path, sys.argv[1:])
output.mkdir(parents=True, exist_ok=True)
uri = database.resolve().as_uri() + "?mode=ro"
with sqlite3.connect(uri, uri=True) as db:
    rows = db.execute("""
    SELECT DISTINCT a.beach_state,a.beach_id,a.beach_name,
        a.start_latitude_measure,a.start_longitude_measure,a.end_latitude_measure,a.end_longitude_measure
    FROM beach_attr a
    WHERE a.beach_access='Public' AND a.historical_id_flag='N' AND a.dormant_status IS NULL
      AND a.beach_state NOT IN ('IL','IN','MI','MN','OH','PA','WI')
      AND (a.beach_state <> 'NY' OR max(a.start_latitude_measure,a.end_latitude_measure) < 41.8)
      AND (a.beach_state IN ('AK','AS','GU','HI','MP','PR','VI','ST') OR EXISTS(
          SELECT 1 FROM beach_rad_l l WHERE a.source_joinkey=l.source_joinkey AND l.coastal='Y'))
      AND a.start_latitude_measure BETWEEN -90 AND 90 AND a.end_latitude_measure BETWEEN -90 AND 90
      AND a.start_longitude_measure BETWEEN -180 AND 180 AND a.end_longitude_measure BETWEEN -180 AND 180
      AND a.beach_name IS NOT NULL
    ORDER BY a.beach_state,a.beach_id,a.beach_name
    """)
    pacific = set("AK AS CA GU HI MP OR WA".split())
    atlantic = set("CT DE GA MA MD ME NC NH NJ NY RI SC VA".split())
    groups = {"pacific": [], "atlantic": [], "gulf-and-islands": []}
    for state, identifier, name, *coords in rows:
        group = "pacific" if state in pacific else "atlantic" if state in atlantic else "gulf-and-islands"
        # Eliminate delimiter/control code injection without altering ordinary names.
        clean = " ".join(name.split()).replace('"', "'")
        if clean:
            groups[group].append([state, identifier, clean, *(f"{v:.5f}".rstrip("0").rstrip(".") for v in coords)])
    for group, subset in groups.items():
        with (output / (group + ".tsv")).open("w", newline="", encoding="utf-8") as file:
            csv.writer(file, delimiter="\t", lineterminator="\n", quoting=csv.QUOTE_NONE).writerows(subset)
