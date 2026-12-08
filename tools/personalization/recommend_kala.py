"""Retrieve flashcard candidates from the complete KALA meaning index."""

import argparse
from collections import OrderedDict
from contextlib import closing
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import sqlite3
import unicodedata

import faiss
import numpy as np

from e5_retrieval import BATCH_SIZE, E5Encoder
from kala_retrieval import DEFAULT_DATASET, DEFAULT_INDEX, DEFAULT_MODEL, ROOT

LEVELS = ("A1", "A2", "B1")
TOPIC_WINDOW = 0.025
MAX_GROUPS = 4
MIN_GROUP_SUPPORT = 0.45
GLOSS_RERANK_SIZE = 8
MEANINGS_PER_LEVEL = 28
LABEL_PENALTY = {"character_estimate": 0.035, "taxonomy_fallback": 0.035, "lexical_estimate": 0.012}


def key(text):
    return unicodedata.normalize("NFKC", text).strip().casefold()


class QueryVectors:
    def __init__(self, encoder, prefix="query"):
        self.encoder = encoder
        self.prefix = prefix
        self.cache = OrderedDict()

    def encode(self, texts):
        missing = list(dict.fromkeys(text for text in texts if text not in self.cache))
        for start in range(0, len(missing), BATCH_SIZE):
            batch = missing[start:start + BATCH_SIZE]
            self.cache.update(zip(batch, self.encoder.encode_batch(batch, self.prefix), strict=True))
        result = np.stack([self.cache[text] for text in texts])
        for text in texts:
            self.cache.move_to_end(text)
        while len(self.cache) > 256:
            self.cache.popitem(last=False)
        return result


class Catalogue:
    def __init__(self, encoder):
        self.encoder = QueryVectors(encoder)
        self.gloss_vectors = QueryVectors(encoder, "passage")
        self.index = faiss.read_index(str(DEFAULT_INDEX / "meanings.faiss"))
        metadata = json.loads((DEFAULT_INDEX / "index.json").read_text(encoding="utf-8"))
        if (
            not isinstance(self.index, faiss.IndexFlatIP)
            or self.index.d != encoder.dimension
            or self.index.ntotal != metadata["meaningCount"]
            or metadata.get("limit") is not None
        ):
            raise ValueError("Recommendations require the full KALA FAISS index.")
        rows = json.loads((ROOT / "kala-topics.json").read_text(encoding="utf-8"))
        self.descriptions = {topic: f"{title}. {description}" for topic, title, description, *_ in rows}
        self.topic_order = list(self.descriptions)
        self.topic_vectors = self.encoder.encode(list(self.descriptions.values()))
        self.ids = []
        self.spellings = []
        self.original_spellings = []
        self.levels = []
        self.labels = []
        buckets = {(topic, level): [] for topic in self.descriptions for level in LEVELS}
        self.uri = (DEFAULT_INDEX / "senses.sqlite").resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(self.uri, uri=True)) as db:
            rows = db.execute("""
                SELECT position, meaning_id, json_extract(payload, '$.spelling'),
                       json_extract(payload, '$.cefr'), json_extract(payload, '$.topicIds')
                FROM senses ORDER BY position
            """)
            for position, meaning, spelling, level, labels in rows:
                if position != len(self.ids):
                    raise ValueError("KALA FAISS positions and SQLite meanings disagree.")
                known = tuple(topic for topic in json.loads(labels) if topic in self.descriptions)
                self.ids.append(meaning)
                normalized = key(spelling)
                self.spellings.append(spelling if spelling == normalized else normalized)
                self.original_spellings.append(spelling)
                self.levels.append(level)
                self.labels.append(known)
                for topic in known:
                    if level in LEVELS:
                        buckets[topic, level].append(position)
        if len(self.ids) != self.index.ntotal or any(not rows for rows in buckets.values()):
            raise ValueError("KALA learning labels do not cover the full index or all study topics.")
        self.positions = {meaning: position for position, meaning in enumerate(self.ids)}
        self.buckets = {bucket: np.asarray(rows, dtype=np.int64) for bucket, rows in buckets.items()}
        self.label_penalties = np.zeros(len(self.ids), dtype=np.float32)
        with (DEFAULT_DATASET / "goi-y.jsonl").open(encoding="utf-8") as labels:
            for position, (meaning_id, line) in enumerate(zip(self.ids, labels, strict=True)):
                label = json.loads(line)
                if label["meaningId"] != meaning_id:
                    raise ValueError("KALA labels and FAISS positions disagree.")
                self.label_penalties[position] = LABEL_PENALTY.get(label["topicSource"], 0.0)

    def describe(self, meaning_ids):
        result = []
        for meaning in dict.fromkeys(meaning_ids):
            position = self.positions.get(meaning)
            if position is None or self.levels[position] not in LEVELS:
                continue
            result.append({
                "meaningId": meaning,
                "spelling": self.original_spellings[position],
                "cefr": self.levels[position],
                "topicIds": self.labels[position],
            })
        return result

    def groups(self, vectors):
        scores, positions = self.index.search(vectors, 128)
        grouped = {}
        topic_affinity = vectors @ self.topic_vectors.T
        for row, (distances, hits) in enumerate(zip(scores, positions, strict=True)):
            per_topic = {}
            for distance, position in zip(distances, hits, strict=True):
                if position < 0:
                    continue
                for topic in self.labels[position]:
                    words = per_topic.setdefault(topic, {})
                    words.setdefault(self.spellings[position], float(distance - self.label_penalties[position]))
            if not per_topic:
                continue
            anchors = dict(zip(self.descriptions, topic_affinity[row], strict=True))
            ranked = sorted(
                ((topic, 0.65 * anchors[topic] + 0.35 * np.mean(sorted(words.values(), reverse=True)[:3]))
                 for topic, words in per_topic.items()),
                key=lambda pair: -pair[1],
            )
            best = ranked[0][1]
            near = [(topic, 1 - (best - value) / TOPIC_WINDOW)
                    for topic, value in ranked[:MAX_GROUPS] if best - value < TOPIC_WINDOW]
            weight = 1 / (1 + 0.08 * row)
            total = sum(affinity for _, affinity in near)
            for topic, affinity in near:
                grouped.setdefault(topic, []).append((row, weight * affinity / total))
        return grouped

    def rerank_glosses(self, scores, shortlist, query, topic):
        if len(shortlist) < 2:
            return
        markers = ",".join("?" for _ in shortlist)
        with closing(sqlite3.connect(self.uri, uri=True)) as db:
            glosses = db.execute(
                f"SELECT meaning_id, json_extract(payload, '$.text'), "
                f"json_extract(payload, '$.example') FROM senses WHERE meaning_id IN ({markers})",
                shortlist,
            ).fetchall()
        if len(glosses) < 2:
            return
        vectors = self.gloss_vectors.encode([
            f"{(gloss or '')[:125]}. {(example or '')[:75]}" for _, gloss, example in glosses
        ])
        affinities = vectors @ query[0]
        topic_affinities = vectors @ self.topic_vectors.T
        margin = topic_affinities[:, self.topic_order.index(topic)] - topic_affinities.max(axis=1)
        adjustments = 0.85 * np.clip(affinities - np.median(affinities), -0.12, 0.08) + 0.7 * margin
        for (meaning_id, _, _), adjustment in zip(glosses, adjustments, strict=True):
            scores[meaning_id] += float(adjustment)

    def recommend(self, queries, topic_id, active, grouped, excluded):
        query_vectors = self.encoder.encode(queries) if queries else None
        evidence = self.groups(query_vectors) if query_vectors is not None else {}
        support = {topic: sum(weight for _, weight in rows) for topic, rows in evidence.items()}
        strongest = max(support.values(), default=0)
        if grouped and support:
            topics = [topic for topic, weight in sorted(support.items(), key=lambda pair: -pair[1])
                      if weight >= strongest * MIN_GROUP_SUPPORT]
            if active:
                topics = [active] + [topic for topic in topics if topic != active]
            topics = topics[:MAX_GROUPS]
        else:
            topics = [active or topic_id] if grouped else [topic_id]
        blocked = np.zeros(len(self.ids), dtype=np.bool_)
        positions = [self.positions[meaning] for meaning in excluded if meaning in self.positions]
        blocked[positions] = True
        looked_up = {key(query) for query in queries}
        desc_vectors = self.encoder.encode([self.descriptions[topic] for topic in topics])
        groups = []
        for topic, context in zip(topics, desc_vectors, strict=True):
            rows = evidence.get(topic)
            if rows:
                row_ids, weights = map(list, zip(*rows, strict=True))
                query = np.average(query_vectors[row_ids], axis=0, weights=weights) * 0.65 + context * 0.35
            elif query_vectors is not None:
                query = np.mean(query_vectors, axis=0) * 0.5 + context * 0.5
            else:
                query = context
            query = np.asarray([query / np.linalg.norm(query)], dtype=np.float32)
            scores = {}
            for level in LEVELS:
                candidates = self.buckets[topic, level]
                candidates = candidates[~blocked[candidates]]
                if not len(candidates):
                    continue
                selector = faiss.IDSelectorArray(candidates)
                params = faiss.SearchParameters()
                params.sel = selector
                distances, hits = self.index.search(
                    query, min(len(candidates), MEANINGS_PER_LEVEL * 6), params=params,
                )
                ranked = sorted(
                    ((float(distance - self.label_penalties[position]), position)
                     for distance, position in zip(distances[0], hits[0], strict=True) if position >= 0),
                    key=lambda hit: -hit[0],
                )
                seen = set(looked_up)
                spotlight = []
                for distance, position in ranked:
                    if self.spellings[position] in seen:
                        continue
                    seen.add(self.spellings[position])
                    meaning_id = self.ids[position]
                    scores[meaning_id] = float(distance)
                    if len(spotlight) < GLOSS_RERANK_SIZE:
                        spotlight.append(meaning_id)
                    if len(seen) - len(looked_up) >= MEANINGS_PER_LEVEL:
                        break
                self.rerank_glosses(scores, spotlight, query, topic)
            groups.append({"topicId": topic, "scores": scores, "support": support.get(topic, 0)})
        return {
            "indexSize": self.index.ntotal,
            "support": {topic: weight for topic, weight in support.items() if weight >= strongest * MIN_GROUP_SUPPORT},
            "groups": groups,
        }


def handler_for(catalogue):
    class RecommendationHandler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path not in ("/recommend", "/meanings"):
                self.send_error(404)
                return
            self.connection.settimeout(5)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 12_000_000:
                    raise ValueError()
                payload = json.loads(self.rfile.read(size))
                if self.path == "/meanings":
                    meanings = payload["meaningIds"]
                    if not isinstance(meanings, list) or not 1 <= len(meanings) <= 500 or not all(
                        isinstance(meaning, str) and 1 <= len(meaning) <= 160 for meaning in meanings
                    ):
                        raise ValueError()
                    self.send_json(catalogue.describe(meanings))
                    return
                queries = payload["queries"]
                topic = payload["topicId"]
                active = payload.get("activeTopicId")
                grouped = payload["grouped"]
                excluded = payload["excludeMeaningIds"]
                if not (
                    isinstance(queries, list) and len(queries) <= 50
                    and all(isinstance(item, str) and 2 <= len(item.strip()) <= 100 for item in queries)
                    and topic in catalogue.descriptions
                    and (active is None or active in catalogue.descriptions)
                    and isinstance(grouped, bool)
                    and isinstance(excluded, list) and len(excluded) <= catalogue.index.ntotal
                    and all(isinstance(item, str) and 1 <= len(item) <= 160 for item in excluded)
                ):
                    raise ValueError()
            except (ValueError, KeyError, TypeError, OSError):
                self.send_error(400, "Invalid recommendation request")
                return
            self.send_json(catalogue.recommend(queries, topic, active, grouped, excluded))

        def send_json(self, result):
            body = json.dumps(result, allow_nan=False, separators=(",", ":")).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except OSError:
                # The caller may already have fallen back or cancelled.
                pass

        def log_message(self, *_args):
            pass

    return RecommendationHandler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    faiss.omp_set_num_threads(2)
    catalogue = Catalogue(E5Encoder(DEFAULT_MODEL))
    with HTTPServer(("127.0.0.1", args.port), handler_for(catalogue)) as server:
        print(f"KALA E5 + FAISS recommendations ready ({catalogue.index.ntotal} indexed meanings).", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
