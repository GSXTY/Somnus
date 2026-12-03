"""Repair accumulated local engine authentication cookies without clearing user data.

Preview: python tools/repair-native-host-cookies.py
Apply after exiting Somnus: python tools/repair-native-host-cookies.py --apply
"""
from contextlib import closing
import argparse
import csv
import io
import os
from pathlib import Path
import sqlite3
import subprocess
from datetime import datetime, timezone


def somnus_running():
    result = subprocess.run(
        ["tasklist", "/FI", "IMAGENAME eq Somnus.exe", "/FO", "CSV", "/NH"],
        capture_output=True, text=True, check=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    return any(row and row[0].lower() == "somnus.exe"
               for row in csv.reader(io.StringIO(result.stdout)))


def repair(database, backup_dir, apply=False, running=somnus_running):
    if running():
        raise RuntimeError("Exit Somnus completely, including its tray icon, before running this tool.")
    database = Path(database).resolve(strict=True)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=1)) as source:
        count = source.execute(
            "SELECT count(*) FROM cookies WHERE host_key = ? AND substr(name,1,9) = ?",
            ("127.0.0.1", "dsh-auth-"),
        ).fetchone()[0]
        if not apply or count == 0:
            return count, None
        backup_dir = Path(backup_dir).resolve()
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup = backup_dir / ("Cookies-before-auth-repair-" + stamp + ".sqlite")
        with closing(sqlite3.connect(backup)) as destination:
            source.backup(destination)
    if running():
        raise RuntimeError("Somnus restarted; no cookies were changed. The backup is retained.")
    with closing(sqlite3.connect(database.as_uri() + "?mode=rw", uri=True, timeout=1)) as target, target:
        target.execute("BEGIN IMMEDIATE")
        removed = target.execute(
            "DELETE FROM cookies WHERE host_key = ? AND substr(name,1,9) = ?",
            ("127.0.0.1", "dsh-auth-"),
        ).rowcount
    return removed, backup


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Back up then remove only local engine authentication cookies")
    parser.add_argument("--backup-dir", type=Path, default=Path(__file__).resolve().parents[1] / ".source-build-cache" / "startup-diagnostics")
    args = parser.parse_args()
    database = Path(os.environ["APPDATA"]) / "VVFLY" / "SomnusNext" / "Network" / "Cookies"
    try:
        count, backup = repair(database, args.backup_dir, args.apply)
    except (OSError, RuntimeError, sqlite3.Error, subprocess.SubprocessError) as error:
        parser.exit(1, "Repair stopped: " + str(error) + "\n")
    print(("Removed" if args.apply else "Would remove") + f" {count} local engine authentication cookies.")
    if backup:
        print("Backup: " + str(backup))
    if not args.apply:
        print("Preview only. Exit Somnus, then rerun with --apply to repair.")


if __name__ == "__main__":
    main()
