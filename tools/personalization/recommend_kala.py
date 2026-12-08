"""Score published KALA candidates against recent queries on the local setup host."""

import argparse
from collections import OrderedDict
from contextlib import closing
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import sqlite3

import faiss
import numpy as np

from e5_retrieval import BATCH_SIZE, E5Encoder
from kala_retrieval import DEFAULT_INDEX, DEFAULT_MODEL, ROOT


TOPIC_SIMILARITY_WINDOW = 0.025
MAX_TOPICS_PER_QUERY = 4


def load_candidate_vectors(dimension):
    groups = json.loads((ROOT / "kala-local-topic-core.json").read_text(encoding="utf-8"))
    ids = list(dict.fromkeys(meaning_id for _, _, entries in groups for _, meaning_id in entries))
    index = faiss.read_index(str(DEFAULT_INDEX / "meanings.faiss"))
    if not isinstance(index, faiss.IndexFlatIP) or index.d != dimension:
        raise ValueError("KALA FAISS index is incompatible with the E5 model.")
    database = (DEFAULT_INDEX / "senses.sqlite").resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(database, uri=True)) as connection:
        placeholders = ",".join("?" for _ in ids)
        rows = connection.execute(
            f"SELECT meaning_id, position FROM senses WHERE meaning_id IN ({placeholders})", ids
        ).fetchall()
    if len(rows) != len(ids) or any(not 0 <= position < index.ntotal for _, position in rows):
        raise ValueError("Some published KALA candidates are missing from the FAISS index.")
    vectors = index.reconstruct_batch(np.array([position for _, position in rows], dtype=np.int64))
    return {meaning_id: vector for (meaning_id, _), vector in zip(rows, vectors, strict=True)}


class QueryVectors:
    def __init__(self, encoder):
        self.encoder = encoder
        self.cache = OrderedDict()

    def encode(self, queries):
        missing = list(dict.fromkeys(query for query in queries if query not in self.cache))
        for start in range(0, len(missing), BATCH_SIZE):
            batch = missing[start:start + BATCH_SIZE]
            self.cache.update(zip(batch, self.encoder.encode_batch(batch, "query"), strict=True))
        result = np.stack([self.cache[query] for query in queries])
        for query in queries:
            self.cache.move_to_end(query)
        while len(self.cache) > 256:
            self.cache.popitem(last=False)
        return result


def score_candidates(query_vectors, vectors, queries, candidates, topics=None):
    ids = [meaning_id for meaning_id in dict.fromkeys(candidates) if meaning_id in vectors]
    if not ids:
        return [] if topics else {}
    index = faiss.IndexFlatIP(query_vectors.encoder.dimension)
    index.add(np.stack([vectors[meaning_id] for meaning_id in ids]))
    scores, positions = index.search(query_vectors.encode(queries), len(ids))
    matrix = np.empty_like(scores)
    np.put_along_axis(matrix, positions, scores, axis=1)
    weights = 1.0 / (1.0 + 0.08 * np.arange(len(queries)))

    def combine(rows, columns, evidence):
        values = np.average(matrix[np.ix_(rows, columns)], axis=0, weights=evidence)
        return {ids[column]: float(value) for column, value in zip(columns, values, strict=True)}

    if not topics:
        return combine(list(range(len(queries))), list(range(len(ids))), weights)

    by_id = {meaning_id: index for index, meaning_id in enumerate(ids)}
    columns = {
        topic: [by_id[meaning_id] for meaning_id in members if meaning_id in by_id]
        for topic, members in topics.items()
    }
    columns = {topic: members for topic, members in columns.items() if members}
    grouped_queries = {}
    for query_index, row in enumerate(matrix):
        similarities = sorted(
            ((topic, float(np.max(row[members]))) for topic, members in columns.items()),
            key=lambda match: -match[1],
        )
        if not similarities:
            continue
        best = similarities[0][1]
        near = [
            (topic, 1.0 - (best - score) / TOPIC_SIMILARITY_WINDOW)
            for topic, score in similarities[:MAX_TOPICS_PER_QUERY]
            if best - score < TOPIC_SIMILARITY_WINDOW
        ]
        # Split this lookup's weight across topics, so adding a label cannot multiply its vote.
        total = sum(affinity for _, affinity in near)
        for topic, affinity in near:
            weight = float(weights[query_index]) * affinity / total
            grouped_queries.setdefault(topic, []).append((query_index, weight))

    groups = []
    for topic, evidence in grouped_queries.items():
        rows, topic_weights = map(list, zip(*evidence, strict=True))
        groups.append({
            "topicId": topic,
            "support": sum(topic_weights),
            "scores": combine(rows, columns[topic], topic_weights),
        })
    return sorted(groups, key=lambda group: -group["support"])


def handler_for(encoder, vectors):
    query_vectors = QueryVectors(encoder)
    class RecommendationHandler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path not in ("/rank", "/group"):
                self.send_error(404)
                return
            self.connection.settimeout(5)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 180_000:
                    raise ValueError()
                payload = json.loads(self.rfile.read(size))
                queries, candidates = payload["queries"], payload["candidates"]
                topics = payload["topics"] if self.path == "/group" else None
                if not (
                    isinstance(queries, list) and 1 <= len(queries) <= 50
                    and all(isinstance(item, str) and 2 <= len(item.strip()) <= 100 for item in queries)
                    and isinstance(candidates, list) and 1 <= len(candidates) <= 600
                    and all(isinstance(item, str) and 1 <= len(item) <= 64 for item in candidates)
                    and (topics is None or (
                        isinstance(topics, dict) and 1 <= len(topics) <= 30
                        and all(isinstance(topic, str) and isinstance(members, list)
                                for topic, members in topics.items())
                        and sum(map(len, topics.values())) <= 1200
                        and all(isinstance(member, str) and member in vectors
                                for members in topics.values() for member in members)
                    ))
                ):
                    raise ValueError()
            except (ValueError, KeyError, TypeError, OSError):
                self.send_error(400, "Invalid recommendation request")
                return
            result = score_candidates(query_vectors, vectors, queries, candidates, topics)
            body = json.dumps(result, allow_nan=False, separators=(",", ":")).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except OSError:
                # The caller already fell back after its deadline.
                pass

        def log_message(self, *_args):
            pass

    return RecommendationHandler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    encoder = E5Encoder(DEFAULT_MODEL)
    faiss.omp_set_num_threads(2)
    vectors = load_candidate_vectors(encoder.dimension)
    with HTTPServer(("127.0.0.1", args.port), handler_for(encoder, vectors)) as server:
        print(f"KALA E5 + FAISS recommendations ready ({len(vectors)} candidate meanings).", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
