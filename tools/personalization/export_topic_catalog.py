import argparse
import json
from pathlib import Path

from compare_retrieval import MODEL_ID, MODEL_REVISION, ROOT, e5_scores, passage


def main():
    parser = argparse.ArgumentParser(description="Build the pilot topic catalog and matching dictionary release.")
    parser.add_argument("--seed", type=Path, default=ROOT / "seed.json")
    parser.add_argument("--additions", type=Path)
    parser.add_argument("--release-id", default="personalization-pilot-v1")
    parser.add_argument("--model-path", type=Path)
    parser.add_argument("--catalog", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    args = parser.parse_args()

    seed = json.loads(args.seed.read_text(encoding="utf-8"))
    senses = seed["senses"]
    if args.additions:
        senses += json.loads(args.additions.read_text(encoding="utf-8"))
    if len({sense["meaningId"] for sense in senses}) != len(senses):
        parser.error("Duplicate meaning IDs in seed or additions")
    topics = list(seed["topics"].items())
    scores = e5_scores([title for _, title in topics], [passage(sense) for sense in senses], args.model_path)
    source_id = seed["source"]["id"]
    release_id = args.release_id
    candidates = []
    words = {}
    for index, sense in enumerate(senses):
        # The pilot uses separate IDs so it can coexist with other dictionary releases.
        word_id = f"topic-{sense['wordId']}"
        candidates.append({
            "wordId": word_id,
            "meaningId": sense["meaningId"],
            "cefr": sense["cefr"],
            "topicIds": sense["topicIds"],
            "scores": {topic_id: round(row[index], 6) for (topic_id, _), row in zip(topics, scores, strict=True)},
        })
        word = words.setdefault(word_id, {
            "wordId": word_id,
            "version": 1,
            "spelling": sense["spelling"],
            "otherSpellings": [],
            "meanings": [],
            "dictionaryRefs": [{"sourceId": source_id, "sourceEntryId": sense["wordId"], "sourceVersion": "1"}],
            "active": True,
            "listenAllowed": True,
        })
        word["meanings"].append({
            "id": sense["meaningId"],
            **{field: sense[field] for field in ("text", "partOfSpeech", "example", "exampleTranslation")},
        })

    catalog = {
        "releaseId": release_id,
        "model": {"id": MODEL_ID, "revision": MODEL_REVISION},
        "topics": [{"id": id_, "title": title} for id_, title in topics],
        "candidates": candidates,
    }
    manifest = {
        "releaseId": release_id,
        "sources": [{
            "sourceId": source_id,
            "name": seed["source"]["name"],
            "version": "1",
            "license": "Original demonstration text authored for fallEN.",
            "redistributionAllowed": True,
        }],
        "words": list(words.values()),
        "connections": [],
    }
    for path, payload in ((args.catalog, catalog), (args.manifest, manifest)):
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
        "learningCatalog": {"topics": catalog["topics"], "candidates": candidates},
