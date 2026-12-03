"""Validate the public data before publishing a scheduled check."""
import json
from pathlib import Path
import re
import subprocess
import sys
from datetime import datetime


def validate(data):
    if data.get("storageAvailable") is not True or not data.get("broadcasts"):
        raise ValueError("Missing public archive")
    records = {}
    for row in data["broadcasts"]:
        video = row["videoId"]
        if (not re.fullmatch(r"[\w-]{11}", video, re.ASCII) or row["id"] != video or video in records
                or row["sourceUrl"] != f"https://www.youtube.com/watch?v={video}"):
            raise ValueError("Invalid or duplicate public broadcast")
        if not isinstance(row["summary"], list) or not isinstance(row["agendas"], list):
            raise ValueError(f"Invalid reading data for {video}")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", row["date"]):
            raise ValueError(f"Invalid date for {video}")
        cues = row["segments"]
        if not isinstance(cues, list) or any(not isinstance(cue["start"], (int, float))
                                              or cue["start"] < 0 or not cue.get("text") for cue in cues):
            raise ValueError(f"Invalid captions for {video}")
        records[video] = row
    check = data.get("latestCheck")
    if check:
        if not data["runs"] or check != data["runs"][0] or check["status"] not in ("success", "partial", "failed"):
            raise ValueError("Invalid check result")
        datetime.fromisoformat(check["created_at"].replace("Z", "+00:00"))
    return records


if __name__ == "__main__":
    records = validate(json.loads(Path(sys.argv[1]).read_text("utf-8")))
    previous = subprocess.run(["git", "show", "HEAD:data/archive.json"], capture_output=True)
    if previous.returncode == 0:
        for old in json.loads(previous.stdout)["broadcasts"]:
            current = records.get(old["id"])
            if current is None or (old.get("segments") and old["segments"] != current["segments"]):
                raise ValueError("Existing broadcast or original captions changed: " + old["id"])
    print(f"Validated {len(records)} public broadcasts.")
