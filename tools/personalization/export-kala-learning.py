"""Export every structured KALA meaning with local draft topic and CEFR metadata."""

import argparse
from collections import Counter, defaultdict
import csv
from functools import lru_cache
import json
import math
from pathlib import Path
import re
import shutil
import unicodedata

ROOT = Path(__file__).resolve().parent
TOKENS = re.compile(r"[^\W\d_]+", re.UNICODE)
LEVELS = {"A1", "A2", "B1", "B2", "C1", "C2"}
SOURCE_TOPICS = {
    "food and drink": "food", "daily routines": "daily", "travel and holidays": "travel",
    "family": "family", "friends and friendship": "family", "home and housing": "home",
    "shopping": "shopping", "work and jobs": "work", "school and education": "study",
    "health and the body": "health", "technology and the internet": "technology",
    "social media": "technology", "sports and exercise": "sports", "books and reading": "leisure",
    "movies and tv": "leisure", "music": "leisure", "hobbies and free time": "leisure",
    "nature and the environment": "nature", "weather and seasons": "nature",
    "money and banking": "finance", "love and relationships": "emotions",
    "culture and traditions": "culture", "holidays and celebrations": "culture",
}


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def key(value):
    return " ".join(unicodedata.normalize("NFKC", value).lower().split())


def tokens(value):
    return set(TOKENS.findall(key(value)))


def lexical_weights(examples):
    counts = defaultdict(Counter)
    for labels, features in examples:
        for feature in features:
            counts[feature].update(labels)
    return {
        feature: {topic: value * math.log1p(1 / len(by_topic)) / math.sqrt(sum(by_topic.values()))
                  for topic, value in by_topic.items()}
        for feature, by_topic in counts.items()
    }


def character_features(spelling):
    text = "^" + spelling + "$"
    return tuple(sorted({
        text[start:start + size]
        for size in (2, 3, 4)
        for start in range(len(text) - size + 1)
    }))


def difficulty_features(spelling, pos, essential_words):
    parts = spelling.split()
    length = len(spelling.replace(" ", ""))
    return (
        ("pos:" + pos, .7),
        ("length:" + str(min(length // 2, 8)), 1.0),
        ("parts:" + str(min(len(parts), 4)), .7),
        ("essential:" + str(spelling in essential_words), 1.3),
        *[(gram, .45 / max(1, length)) for gram in character_features(spelling)],
    )


def train_difficulty(references, essential_words):
    examples = {
        (key(row["word"]), key(row["part_of_speech"]), row["level"])
        for row in references if row["level"] in LEVELS
    }
    totals = Counter(level for _, _, level in examples)
    levels = sorted(totals)
    feature_counts = defaultdict(Counter)
    for spelling, pos, level in sorted(examples):
        for feature, _ in difficulty_features(spelling, pos, essential_words):
            feature_counts[feature][level] += 1

    @lru_cache(maxsize=60_000)
    def estimate(spelling, pos):
        scores = dict.fromkeys(levels, 0.0)
        for feature, weight in difficulty_features(spelling, pos, essential_words):
            observed = feature_counts.get(feature)
            if not observed:
                continue
            for level in levels:
                scores[level] += weight * math.log((observed[level] + 2) / (totals[level] + 2))
        return max(levels, key=scores.__getitem__)

    return estimate


def export(args):
    topic_rows = load(ROOT / "kala-topics.json")
    topic_names = {topic: title for topic, title, *_ in topic_rows}
    manifest = load(args.converted / "manifest.review.json")
    references = load(args.reference)["data"]
    with args.essential.open(encoding="utf-8-sig") as stream:
        essential_words = {key(line.split("#", 1)[0]) for line in stream if "#" in line}
    estimate_level = train_difficulty(references, essential_words)
    levels_by_pair = defaultdict(set)
    levels_by_word = defaultdict(set)
    topic_by_pair = defaultdict(set)
    for row in references:
        pair = key(row["word"]), key(row["part_of_speech"])
        if row["level"] in LEVELS:
            levels_by_pair[pair].add(row["level"])
            levels_by_word[pair[0]].add(row["level"])
        if topic := SOURCE_TOPICS.get(key(row["topic"])):
            topic_by_pair[pair].add(topic)

    with (args.pilot / "goi-y.csv").open(encoding="utf-8-sig", newline="") as stream:
        pilot = {row["meaningId"]: row for row in csv.DictReader(stream)}
    topic_weights = lexical_weights(
        [([topic], tokens(title + " " + description))
         for topic, title, description, _ in topic_rows]
        + [(topics, tokens(word)) for (word, _), topics in topic_by_pair.items()]
        + [(row["topicIds"].split("|"), tokens(row["meaning"][:350]))
           for row in pilot.values() if row["topicIds"]]
    )
    # Use a level only when the reference sources agree for a word and part of speech.
    # Polysemous words need sense-level evidence, except for the prior E5 review.
    known_words = {(key(word["spelling"]), meaning["id"])
                   for word in manifest["words"] for meaning in word["meanings"]
                   if meaning["id"] in pilot}
    if len(known_words) != len(pilot):
        raise ValueError("Pilot IDs do not match this conversion")

    topic_grams = lexical_weights(
        [(topics, character_features(word)) for (word, _), topics in topic_by_pair.items()]
        + [(row["topicIds"].split("|"), character_features(key(row["word"])))
           for row in pilot.values() if row["topicIds"]]
    )

    def rank_weak_topics(spelling):
        scores = Counter()
        for gram in character_features(spelling):
            for topic, weight in topic_grams.get(gram, {}).items():
                scores[topic] += weight
        return sorted(scores.items(), key=lambda item: (-item[1], item[0]))[:3]

    out = args.output
    out.mkdir(parents=True, exist_ok=False)
    topic_counts = Counter()
    levels_count = Counter()
    topic_sources = Counter()
    cefr_sources = Counter()
    assigned = both = total = 0
    with (out / "goi-y.jsonl").open("w", encoding="utf-8", newline="\n") as stream:
        for word in manifest["words"]:
            spelling = key(word["spelling"])
            word_tokens = tokens(spelling)
            weak_topics = None
            pos_counts = Counter(key(sense["partOfSpeech"]) for sense in word["meanings"])
            for sense in word["meanings"]:
                total += 1
                pos = key(sense["partOfSpeech"])
                pair = spelling, pos
                previous = pilot.get(sense["id"])
                features = tokens(sense["text"][:500] + " " + sense.get("example", "")[:200])
                scores = Counter({topic: 0.9 for topic in topic_by_pair[pair]}) if pos_counts[pos] == 1 else Counter()
                for token in sorted(features | word_tokens):
                    if token not in topic_weights:
                        continue
                    scale = 0.4 if token in word_tokens and pos_counts[pos] > 1 else 1.0
                    for topic, weight in topic_weights[token].items():
                        scores[topic] += scale * weight
                ranked = sorted(scores.items(), key=lambda item: (-item[1], item[0]))[:3]
                proposals = (
                    [topic for topic, score in ranked if score >= 1.2 and score >= ranked[0][1] * .7]
                    if ranked else []
                )
                pilot_tags = previous["topicIds"].split("|") if previous and previous["topicIds"] else []
                if pilot_tags:
                    selected, topic_source = pilot_tags, "e5_pilot"
                elif proposals:
                    selected, topic_source = proposals, "lexical_draft"
                elif ranked:
                    selected, topic_source = [ranked[0][0]], "lexical_estimate"
                else:
                    if weak_topics is None:
                        weak_topics = rank_weak_topics(spelling)
                    ranked = weak_topics
                    selected, topic_source = (
                        ([ranked[0][0]], "character_estimate") if ranked
                        else (["study"], "taxonomy_fallback")
                    )
                level_options = sorted(levels_by_pair[pair])
                if previous and previous["referenceCefr"]:
                    level, level_source = previous["referenceCefr"], "e5_sense_reference"
                elif len(level_options) == 1 and pos_counts[pos] == 1 and not previous:
                    level, level_source = level_options[0], "englishcue_word_pos"
                elif len(levels_by_word[spelling]) == 1:
                    level, level_source = next(iter(levels_by_word[spelling])), "englishcue_word_estimate"
                else:
                    level, level_source = estimate_level(spelling, pos), "difficulty_estimate"
                levels_count[level] += 1
                topic_sources[topic_source] += 1
                cefr_sources[level_source] += 1
                assigned += bool(selected)
                both += bool(selected and level in {"A1", "A2", "B1"})
                topic_counts.update(selected)
                row = {
                    "wordId": word["wordId"], "meaningId": sense["id"],
                    "topicIds": selected, "topicSource": topic_source,
                    "topicCandidates": [
                        {"id": topic, "score": round(score, 4)} for topic, score in ranked
                    ],
                    "cefr": level, "cefrSource": level_source, "cefrCandidates": level_options,
                    "needsReview": True,
                }
                stream.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
    for name in ("manifest.review.json", "supplemental.jsonl", "rejected.jsonl", "report.json"):
        shutil.copyfile(args.converted / name, out / ("conversion-report.json" if name == "report.json" else name))
    report = {
        "schemaVersion": 2, "dictionaryReleaseId": manifest["releaseId"], "source": manifest["sources"],
        "scope": "KALA English–Vietnamese (av)", "topics": topic_names,
        "words": len(manifest["words"]), "meanings": total, "meaningsWithTopics": assigned,
        "meaningsWithTopicsAndA1B1": both, "topicsById": dict(topic_counts), "cefrCounts": dict(levels_count),
        "topicSources": dict(topic_sources), "cefrSources": dict(cefr_sources),
        "method": "local topic and difficulty estimates; E5 pilot and EnglishCue references preferred",
    }
    (out / "bao-cao.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("converted", "reference", "pilot", "essential", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    export(parser.parse_args())
