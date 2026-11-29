import argparse
import json
import math
import re
import unicodedata
from pathlib import Path


ROOT = Path(__file__).resolve().parent
LEVELS = ("A1", "A2", "B1")
MODEL_ID = "intfloat/multilingual-e5-base"
MODEL_REVISION = "d13f1b27baf31030b7fd040960d60d909913633f"


def passage(sense):
    return (
        f"{sense['spelling']} ({sense['partOfSpeech']}). {sense['text']}. "
        f"{sense['example']} {sense['exampleTranslation']}"
    )


def tokens(text):
    return set(re.findall(r"[^\W_]+", unicodedata.normalize("NFC", text).casefold()))


def eligible(sense, case):
    return (
        case["topicId"] in sense["topicIds"]
        and LEVELS.index(sense["cefr"]) <= LEVELS.index(case["cefr"])
        and sense["meaningId"] not in case.get("learnedMeaningIds", [])
    )


def keyword_scores(query, passages):
    query_tokens = tokens(query)
    return [len(query_tokens & tokens(text)) for text in passages]


def e5_scores(queries, passages, model_path):
    import faiss
    import torch
    from transformers import AutoModel, AutoTokenizer

    torch.set_num_threads(min(4, torch.get_num_threads()))
    if model_path:
        model = str(model_path)
        options = {"local_files_only": True}
    else:
        model = MODEL_ID
        options = {"revision": MODEL_REVISION}
    tokenizer = AutoTokenizer.from_pretrained(model, **options)
    encoder = AutoModel.from_pretrained(model, use_safetensors=True, **options).eval()

    def encode(texts, prefix):
        batches = []
        for start in range(0, len(texts), 16):
            inputs = tokenizer(
                [f"{prefix}: {text}" for text in texts[start : start + 16]],
                padding=True,
                truncation=True,
                max_length=512,
                return_tensors="pt",
            )
            with torch.inference_mode():
                outputs = encoder(**inputs).last_hidden_state
                mask = inputs["attention_mask"].unsqueeze(-1)
                pooled = (outputs * mask).sum(dim=1) / mask.sum(dim=1)
                batches.append(torch.nn.functional.normalize(pooled, dim=1))
        return torch.cat(batches).contiguous().numpy()

    vectors = encode(passages, "passage")
    index = faiss.IndexFlatIP(vectors.shape[1])
    index.add(vectors)
    # The pilot ranks the whole catalog so both methods can apply identical filters.
    distances, positions = index.search(encode(queries, "query"), len(passages))
    scores = []
    for row_distances, row_positions in zip(distances, positions, strict=True):
        row = [0.0] * len(passages)
        for score, position in zip(row_distances, row_positions, strict=True):
            row[int(position)] = float(score)
        scores.append(row)
    return scores


def dcg(grades):
    return sum((2**grade - 1) / math.log2(index + 2) for index, grade in enumerate(grades))


def summarize(scores, senses, case, limit):
    candidates = [
        (score, sense) for score, sense in zip(scores, senses, strict=True) if eligible(sense, case)
    ]
    candidates.sort(key=lambda pair: (-pair[0], pair[1]["meaningId"]))
    selected = [sense for _, sense in candidates[:limit]]
    labels = case["relevance"]
    candidate_ids = {sense["meaningId"] for _, sense in candidates}
    missing = labels.keys() - candidate_ids
    if missing:
        raise ValueError(f"{case['id']}: relevance labels for ineligible meanings: {sorted(missing)}")
    ideal = dcg(sorted(labels.values(), reverse=True)[:limit])
    actual = dcg([labels.get(sense["meaningId"], 0) for sense in selected])
    return {
        "candidateCount": len(candidates),
        "ndcg": round(actual / ideal, 4) if ideal else None,
        "entries": [
            {field: sense[field] for field in ("wordId", "meaningId", "spelling", "text", "cefr")}
            for sense in selected
        ],
    }


def main():
    parser = argparse.ArgumentParser(description="Compare E5 + FAISS with keyword overlap.")
    parser.add_argument("--seed", type=Path, default=ROOT / "seed.json")
    parser.add_argument("--cases", type=Path, default=ROOT / "retrieval-cases.json")
    parser.add_argument("--model-path", type=Path, help="Use a local E5 snapshot offline.")
    parser.add_argument("--method", choices=("both", "keyword", "e5"), default="both")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("--limit must be positive")

    seed = json.loads(args.seed.read_text(encoding="utf-8"))
    cases = json.loads(args.cases.read_text(encoding="utf-8"))
    senses = seed["senses"]
    passages = [passage(sense) for sense in senses]
    queries = [f"{seed['topics'][case['topicId']]}. {case['focus']}" for case in cases]

    scores_by_method = {}
    if args.method in ("both", "keyword"):
        scores_by_method["keyword"] = [keyword_scores(query, passages) for query in queries]
    if args.method in ("both", "e5"):
        scores_by_method["e5"] = e5_scores(queries, passages, args.model_path)

    report = {"datasetId": seed["datasetId"], "limit": args.limit, "cases": []}
    for index, case in enumerate(cases):
        report["cases"].append({
            "id": case["id"],
            "topicId": case["topicId"],
            "cefr": case["cefr"],
            "methods": {
                name: summarize(scores[index], senses, case, args.limit)
                for name, scores in scores_by_method.items()
            },
        })
    rendered = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(rendered, encoding="utf-8")
    else:
        print(rendered, end="")


if __name__ == "__main__":
    main()
