import csv
import gzip
import hashlib
import json
import shutil
import sqlite3
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

source, index, overlay, target = map(Path, sys.argv[1:])
manifest = source / "manifest.review.json"
old_labels = source / "goi-y.jsonl"
meta = json.loads((index / "index.json").read_text(encoding="utf-8"))
def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()
for path in (manifest, old_labels):
    if sha(path) != meta["sourceSha256"][path.name]:
        raise ValueError(f"Index does not match {path.name}")

report = json.loads((overlay / "app-topic-coverage100.json").read_text(encoding="utf-8"))
topics = [[topic["id"], topic["title"], topic["title"]] for topic in report["topics"]]
topic_ids = {row[0] for row in topics}
(target / "kala-topics.json").write_text(json.dumps(topics, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
assignments = {}
with gzip.open(overlay / "app-topic-coverage100.csv.gz", "rt", encoding="utf-8-sig") as stream:
    for row in csv.DictReader(stream):
        key = row["meaning_id"]
        if key in assignments or row["app_topic_id"] not in topic_ids:
            raise ValueError(f"Invalid label {key}")
        assignments[key] = (row["app_topic_id"], row["review_priority"] == "yes")

db_path = target / "senses.sqlite"
shutil.copyfile(index / db_path.name, db_path)
labels_path = target / old_labels.name
buckets = set()
review_count = 0
with sqlite3.connect(db_path) as db, labels_path.open("w", encoding="utf-8", newline="\n") as dest:
    rows = db.execute("SELECT position, meaning_id, json_extract(payload, '$.cefr') FROM senses ORDER BY position").fetchall()
    with old_labels.open(encoding="utf-8") as original:
        batch = []
        for expected, (row, line) in enumerate(zip(rows, original, strict=True)):
            position, meaning_id, cefr = row
            label = json.loads(line)
            if (expected, meaning_id, cefr) != (position, label["meaningId"], label["cefr"]):
                raise ValueError(f"Unexpected meaning at {expected}")
            topic, review = assignments.pop(meaning_id)
            review_count += review
            buckets.add((topic, cefr))
            label.update(topicIds=[topic], topicSource="cluster_v3", topicCandidates=[], topicNeedsReview=review)
            dest.write(json.dumps(label, ensure_ascii=False, separators=(",", ":")) + "\n")
            batch.append((json.dumps([topic]), json.dumps(review), position))
        db.executemany("""
          UPDATE senses SET payload=json_set(payload, '$.topicIds', json(?),
          '$.topicNeedsReview', json(?)) WHERE position=?
        """, batch)
if assignments or len(rows) != meta["meaningCount"] or review_count != report["reviewPriority"]:
    raise ValueError("Updated dataset does not match the clustering report")
if not {(topic, level) for topic in topic_ids for level in ("A1", "A2", "B1")} <= buckets:
    raise ValueError("Some topics have no candidates at a supported CEFR level")

meta["sourceSha256"][labels_path.name] = sha(labels_path)
(target / "index.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
archive = target / "kala-topics-v3.zip"
with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=1) as zip_out:
    for item in (target / "index.json", index / "meanings.faiss", db_path, labels_path, target / "kala-topics.json"):
        zip_out.write(item, item.name)
(target / "kala-topics-v3.zip.sha256").write_text(f"{sha(archive)}  {archive.name}\n", encoding="ascii")
print(f"{len(rows)} senses, {len(topics)} topics, {review_count} flagged, {archive.stat().st_size} bytes")
