"""Download the pinned E5 model, build a KALA sense index, and search it locally."""

import argparse
from contextlib import closing
from hashlib import file_digest
from itertools import batched, islice
import json
from pathlib import Path
from shutil import copyfile, copyfileobj
import sqlite3
import sys
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

from compare_retrieval import passage
from e5_retrieval import BATCH_SIZE, E5Encoder, MODEL_ID, MODEL_REVISION


ROOT = Path(__file__).resolve().parent
LOCAL = ROOT.parents[1] / ".local"
DEFAULT_DATASET = ROOT / "data" / "kala-tu-dien-day-du-v2"
DEFAULT_MODEL = LOCAL / "models" / f"multilingual-e5-base-{MODEL_REVISION}"
DEFAULT_INDEX = LOCAL / "kala-topics-v3"
INDEX_URL = (
    "https://github.com/lightzgls/fallen-backend/releases/download/"
    "kala-topics-v3/kala-topics-v3.zip"
)
INDEX_SHA256 = "3083bdd87e77e11f4235d7d129bb361662681b82e6a3c3fbe52d936b8ced9bf7"
INDEX_FILES = ("index.json", "meanings.faiss", "senses.sqlite", "goi-y.jsonl", "kala-topics.json")
MODEL = {"id": MODEL_ID, "revision": MODEL_REVISION}
MODEL_FILES = {
    "config.json": "9dab198f24c8c0879e481cf7822005d5ecbceedbacb390ffafa594e28d31bac4",
    "model.safetensors": "a18a44fad1d0b46ded15928144138cff1135d5cc8233bdd90be5f18822de09a7",
    "sentencepiece.bpe.model": "cfc8146abe2a0488e9e2a0c56de7952f7c11ab059eca145a0a727afce0db2865",
    "special_tokens_map.json": "06e405a36dfe4b9604f484f6a1e619af1a7f7d09e34a8555eb0b77b66318067f",
    "tokenizer_config.json": "efb5c0d09722e5fe59a462cd2a9976ee216d55b037597d997cd3fe833216da15",
    "tokenizer.json": "62c24cdc13d4c9952d63718d6c9fa4c287974249e16b7ade6d5a85e7bbb75626",
}


def sha256(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def invalid_model_files(model_path):
    return [
        name for name, digest in MODEL_FILES.items()
        if not (model_path / name).is_file() or sha256(model_path / name) != digest
    ]


def check_model(model_path):
    invalid = invalid_model_files(model_path)
    if invalid:
        raise ValueError(f"Missing or mismatched E5 files in {model_path}: {', '.join(invalid)}. Run download.")


def download(args):
    from huggingface_hub import snapshot_download

    invalid = invalid_model_files(args.model_path)
    if invalid:
        snapshot_download(
            repo_id=MODEL_ID,
            revision=MODEL_REVISION,
            local_dir=args.model_path,
            allow_patterns=invalid,
            force_download=any((args.model_path / name).is_file() for name in invalid),
        )
        check_model(args.model_path)
    print(args.model_path.resolve())


def full_index_metadata(dataset, labels):
    report = json.loads((dataset / "bao-cao.json").read_text(encoding="utf-8"))
    return {
        "schemaVersion": 1,
        "model": MODEL,
        "sourceSha256": {
            "manifest.review.json": sha256(dataset / "manifest.review.json"),
            "goi-y.jsonl": sha256(labels),
        },
        "dictionaryReleaseId": report["dictionaryReleaseId"],
        "meaningCount": report["meanings"],
        "limit": None,
    }


def check_index_metadata(metadata, expected):
    if any(metadata.get(key) != value for key, value in expected.items()):
        raise ValueError("The index does not match this KALA dataset or E5 revision")


def verify_installed_index(index_dir, dataset):
    missing = [name for name in INDEX_FILES if not (index_dir / name).is_file()]
    if missing:
        raise ValueError(f"Missing FAISS files in {index_dir}: {', '.join(missing)}. Choose a new --index-dir.")
    metadata = json.loads((index_dir / "index.json").read_text(encoding="utf-8"))
    check_index_metadata(metadata, full_index_metadata(dataset, index_dir / "goi-y.jsonl"))


def download_index(args):
    destination = args.index_dir.resolve()
    if destination.exists():
        raise ValueError(f"Index directory already exists: {destination}. Use it or choose a new --index-dir.")
    destination.parent.mkdir(parents=True, exist_ok=True)

    with TemporaryDirectory(prefix=".kala-index-download-", dir=destination.parent) as temporary:
        folder = Path(temporary)
        archive_path = folder / "kala-topics-v3.zip"
        print("Downloading the prebuilt KALA FAISS index...", file=sys.stderr, flush=True)
        with urlopen(INDEX_URL, timeout=120) as response, archive_path.open("wb") as stream:
            copyfileobj(response, stream, length=1024 * 1024)
        if sha256(archive_path) != INDEX_SHA256:
            raise ValueError("Downloaded index failed SHA-256 verification")

        staged = folder / "index"
        with ZipFile(archive_path) as archive:
            names = archive.namelist()
            if len(names) != len(INDEX_FILES) or set(names) != set(INDEX_FILES):
                raise ValueError("Unexpected files in the FAISS archive")
            metadata = json.loads(archive.read("index.json"))
            archive.extractall(staged)
        verify_installed_index(staged, args.dataset)
        staged.rename(destination)

    print(json.dumps({"indexDir": str(destination), "meaningCount": metadata["meaningCount"], "model": MODEL}))


def joined_senses(manifest, labels_path):
    senses = ((word, sense) for word in manifest["words"] for sense in word["meanings"])
    with labels_path.open(encoding="utf-8") as stream:
        labels = map(json.loads, stream)
        for (word, sense), label in zip(senses, labels, strict=True):
            if (word["wordId"], sense["id"]) != (label["wordId"], label["meaningId"]):
                raise ValueError(f"KALA manifest and labels disagree at meaning {sense['id']}")
            yield {
                "wordId": word["wordId"],
                "meaningId": sense["id"],
                "spelling": word["spelling"],
                "partOfSpeech": sense["partOfSpeech"],
                "text": sense["text"],
                "example": sense.get("example", ""),
                "exampleTranslation": sense.get("exampleTranslation", ""),
                "topicIds": label["topicIds"],
                "cefr": label["cefr"],
                "needsReview": label["needsReview"],
            }


def verify_dataset(dataset, labels=None):
    expected_files = (
        "manifest.review.json", "goi-y.jsonl", "bao-cao.json",
        "conversion-report.json", "supplemental.jsonl", "rejected.jsonl",
    )
    missing = [name for name in expected_files if not (dataset / name).is_file()]
    if missing:
        raise ValueError(f"Missing KALA files in {dataset}: {', '.join(missing)}")

    report = json.loads((dataset / "bao-cao.json").read_text(encoding="utf-8"))
    manifest = json.loads((dataset / "manifest.review.json").read_text(encoding="utf-8"))
    word_count = len(manifest["words"])
    if manifest["releaseId"] != report["dictionaryReleaseId"] or word_count != report["words"]:
        raise ValueError("KALA manifest does not match its dataset report")

    seen = set()
    with closing(joined_senses(manifest, labels or dataset / "goi-y.jsonl")) as senses:
        for sense in senses:
            meaning_id = sense["meaningId"]
            if meaning_id in seen or not sense["topicIds"] or not sense["cefr"]:
                raise ValueError(f"Duplicate meaning or incomplete labels at {meaning_id}")
            seen.add(meaning_id)
    if not seen or len(seen) != report["meanings"]:
        raise ValueError("KALA meaning count does not match its dataset report")

    return {
        "dictionaryReleaseId": manifest["releaseId"],
        "wordCount": word_count,
        "meaningCount": len(seen),
    }


def verify(args):
    stats = verify_dataset(args.dataset)
    check_model(args.model_path)
    print(json.dumps({**stats, "model": MODEL}))


def verify_all(args):
    stats = verify_dataset(args.dataset, args.index_dir / "goi-y.jsonl")
    check_model(args.model_path)
    verify_installed_index(args.index_dir, args.dataset)
    print(
        json.dumps(
            {
                **stats,
                "model": MODEL,
                "indexDir": str(args.index_dir.resolve()),
            }
        )
    )


def build(args):
    import faiss

    destination = args.index_dir.resolve()
    if destination.exists():
        raise ValueError(f"Index directory already exists: {destination}. Choose a new --index-dir.")
    manifest_path = args.dataset / "manifest.review.json"
    labels_path = args.dataset / "goi-y.jsonl"
    source_paths = (manifest_path, labels_path)
    source_hashes = {path.name: sha256(path) for path in source_paths}
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    check_model(args.model_path)
    encoder = E5Encoder(args.model_path, args.device)
    index = faiss.IndexFlatIP(encoder.dimension)
    destination.parent.mkdir(parents=True, exist_ok=True)

    with TemporaryDirectory(prefix=".kala-index-", dir=destination.parent) as temporary:
        staged = Path(temporary) / "index"
        staged.mkdir()
        with closing(sqlite3.connect(staged / "senses.sqlite")) as catalog, catalog:
            catalog.execute(
                "CREATE TABLE senses (position INTEGER PRIMARY KEY, meaning_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL)"
            )
            with closing(joined_senses(manifest, labels_path)) as senses:
                for batch in batched(islice(senses, args.limit), args.batch_size):
                    start = index.ntotal
                    index.add(encoder.encode_batch([passage(sense) for sense in batch], "passage"))
                    catalog.executemany(
                        "INSERT INTO senses VALUES (?, ?, ?)",
                        ((i, sense["meaningId"], json.dumps(sense, ensure_ascii=False))
                         for i, sense in enumerate(batch, start)),
                    )
                    if index.ntotal // 8192 > start // 8192:
                        print(f"Indexed {index.ntotal:,} meanings", file=sys.stderr, flush=True)

        if not index.ntotal:
            raise ValueError("The dataset has no meanings to index")
        if source_hashes != {path.name: sha256(path) for path in source_paths}:
            raise ValueError("The dataset changed during the build. Run build again against a stable copy.")
        copyfile(labels_path, staged / labels_path.name)
        topics = args.dataset / "kala-topics.json"
        copyfile(topics if topics.is_file() else ROOT / topics.name, staged / topics.name)
        faiss.write_index(index, str(staged / "meanings.faiss"))
        metadata = {
            "schemaVersion": 1,
            "dictionaryReleaseId": manifest["releaseId"],
            "sourceSha256": source_hashes,
            "model": MODEL,
            "meaningCount": index.ntotal,
            "dimension": index.d,
            "limit": args.limit,
        }
        (staged / "index.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
        staged.rename(destination)
    print(json.dumps(metadata))


def search(args):
    import faiss

    query = args.query.strip()
    if not query:
        raise ValueError("Enter a nonempty query")
    metadata = json.loads((args.index_dir / "index.json").read_text(encoding="utf-8"))
    if metadata.get("schemaVersion") != 1 or metadata.get("model") != MODEL:
        raise ValueError("Incompatible index metadata. Rebuild with this version of the script.")
    check_model(args.model_path)
    encoder = E5Encoder(args.model_path, args.device)
    index = faiss.read_index(str(args.index_dir / "meanings.faiss"))
    if (not isinstance(index, faiss.IndexFlatIP)
            or index.d != encoder.dimension or index.d != metadata["dimension"]
            or index.ntotal < 1 or index.ntotal != metadata["meaningCount"]):
        raise ValueError("FAISS index does not match its metadata")

    scores, positions = index.search(encoder.encode_batch([query], "query"), min(args.top_k, index.ntotal))
    database = (args.index_dir / "senses.sqlite").resolve().as_uri() + "?mode=ro"
    results = []
    with closing(sqlite3.connect(database, uri=True)) as catalog:
        for score, position in zip(scores[0], positions[0], strict=True):
            row = catalog.execute("SELECT payload FROM senses WHERE position = ?", (int(position),)).fetchone()
            if row is None:
                raise ValueError(f"Missing sense for FAISS position {position}")
            results.append({"score": float(score), **json.loads(row[0])})
    rendered = json.dumps({"query": query, "results": results}, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(rendered, encoding="utf-8")
    else:
        sys.stdout.buffer.write(rendered.encode("utf-8"))


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be positive")
    return number


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    download_parser = commands.add_parser("download", help="Download and verify the pinned E5 snapshot")
    download_index_parser = commands.add_parser(
        "download-index", help="Download and verify the prebuilt KALA FAISS index",
    )
    verify_parser = commands.add_parser("verify", help="Check that the complete KALA dataset and pinned E5 snapshot are present")
    verify_all_parser = commands.add_parser(
        "verify-all",
        help="Check that the KALA dataset, pinned E5 snapshot, and FAISS index are all present and compatible",
    )
    build_parser = commands.add_parser("build", help="Build one FAISS vector per KALA meaning")
    search_parser = commands.add_parser("search", help="Run E5 similarity search against a built index")
    for command in (download_parser, verify_parser, verify_all_parser, build_parser, search_parser):
        command.add_argument("--model-path", type=Path, default=DEFAULT_MODEL)
    for command in (download_index_parser, verify_all_parser, build_parser, search_parser):
        command.add_argument("--index-dir", type=Path, default=DEFAULT_INDEX)
    for command in (build_parser, search_parser):
        command.add_argument("--device", choices=("auto", "cpu", "cuda"), default="auto")

    download_parser.set_defaults(run=download)
    download_index_parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    download_index_parser.set_defaults(run=download_index)
    verify_parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    verify_parser.set_defaults(run=verify)
    verify_all_parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    verify_all_parser.set_defaults(run=verify_all)
    build_parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    build_parser.add_argument("--batch-size", type=positive_int, default=BATCH_SIZE)
    build_parser.add_argument("--limit", type=positive_int, help="Index the first N meanings for a quick check")
    build_parser.set_defaults(run=build)
    search_parser.add_argument("query")
    search_parser.add_argument("--top-k", type=positive_int, default=10)
    search_parser.add_argument("--output", type=Path, help="Write UTF-8 JSON to a file")
    search_parser.set_defaults(run=search)

    args = parser.parse_args()
    try:
        args.run(args)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"{parser.prog}: {error}\n")


if __name__ == "__main__":
    main()
