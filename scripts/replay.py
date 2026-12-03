"""Run the live updater against a throwaway copy missing one known completed broadcast."""
from pathlib import Path
import tempfile
import json
from update import ROOT, feed, streams, update

archive = json.loads((ROOT / "data/archive.json").read_text("utf-8"))
known = {row["id"] for row in archive["broadcasts"] if row["segments"]}
_, _, cards = streams()
published = feed()
sample = next((video for video in cards if video in known and video in published), None)
if not sample:
    raise RuntimeError("No currently verifiable completed broadcast for a replay")
with tempfile.TemporaryDirectory() as directory:
    file = Path(directory) / "archive.json"
    archive["broadcasts"] = [row for row in archive["broadcasts"] if row["id"] != sample]
    file.write_text(json.dumps(archive, ensure_ascii=False), encoding="utf-8")
    update(file)
    data = json.loads(file.read_text("utf-8"))
    matches = [r for r in data["broadcasts"] if r["id"] == sample]
    if len(matches) != 1:
        raise RuntimeError("A previously verified, completed broadcast was not rediscovered")
    row = matches[0]
    if not row["segments"] and (row["summary"] or data["latestCheck"]["status"] == "success"):
        raise RuntimeError("Missing captions were not reported correctly")
    print(json.dumps({"replayed":sample, "dateBasis":row["dateBasis"], "status":data["latestCheck"]["status"],
                      "captions":len(row["segments"]), "source":row["sourceUrl"]}))
