import argparse
from collections import Counter
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3

from lexical import Node, Tree, normalize_key, part_of_speech


HEADINGS = re.compile(r'<div\b[^>]*class\s*=\s*[\'"]w[\'"][^>]*>(.*?)</div>', re.I | re.S)
ANTONYM = re.compile(r'^\s*[•·]?\s*(?:từ trái nghĩa|antonyms?)\s*:', re.I)


def text(html):
    def render(node):
        if isinstance(node, str):
            return node
        if node.tag in {"script", "style"}:
            return ""
        if node.tag in {"br", "hr"}:
            return "\n"
        return "".join(render(child) for child in node.children)
    return render(Tree(html).root).strip()


def synonym_groups(html, spelling):
    for attrs, body in re.findall(r'<section\b([^>]*)>(.*?)</section>', html, re.I | re.S):
        section = Tree("<section " + attrs + "></section>").root.children[0]
        if not isinstance(section, Node) or section.attrs.get("data-section-index") != "3":
            continue
        headings = list(HEADINGS.finditer(body))
        for index, heading in enumerate(headings):
            label = re.fullmatch(r'(.+?)\s+\(([^()]+)\)', text(heading[1]).strip())
            if not label or normalize_key(label[1]) != normalize_key(spelling):
                continue
            pos = part_of_speech(label[2])
            if pos == "other":
                continue
            end = headings[index + 1].start() if index + 1 < len(headings) else len(body)
            for line in text(body[heading.end():end]).splitlines():
                if ANTONYM.match(line):
                    continue
                for token in line.split(","):
                    token = re.sub(r'\s*\([^()]*\)\s*$', '', token).strip()
                    if re.fullmatch(r"[A-Za-z][A-Za-z '\-]*", token):
                        yield pos, normalize_key(token)


def extract(database, manifest_bytes):
    manifest = json.loads(manifest_bytes)
    words = {word["wordId"]: word for word in manifest["words"] if word["active"]}
    aliases = {}
    for word in words.values():
        for spelling in [word["spelling"], *word["otherSpellings"]]:
            aliases[normalize_key(spelling)] = word
    refs = {}
    for word in words.values():
        for ref in word["dictionaryRefs"]:
            if ref["sourceEntryId"].startswith("av:"):
                refs[ref["sourceEntryId"][3:]] = (word, ref)
    links = {}
    stats = Counter()
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        for spelling, html in db.execute("SELECT word, entry_html FROM av WHERE entry_html LIKE '%data-section-index=%'"):
            if spelling not in refs:
                continue
            word, ref = refs[spelling]
            for pos, target_key in synonym_groups(html, spelling):
                stats["listedTargets"] += 1
                target = aliases.get(target_key)
                if not target or target["wordId"] == word["wordId"]:
                    stats["missingOrSelfTarget"] += 1
                    continue
                source_senses = [sense for sense in word["meanings"] if sense["partOfSpeech"] == pos]
                target_senses = [sense for sense in target["meanings"] if sense["partOfSpeech"] == pos]
                if len(source_senses) != 1 or len(target_senses) != 1:
                    stats["ambiguousSense"] += 1
                    continue
                key = (word["wordId"], source_senses[0]["id"], target["wordId"], target_senses[0]["id"])
                links.setdefault(key, []).append(ref)
    connections = []
    for (source, source_sense, target, target_sense), provenance in sorted(links.items()):
        reverse = links.get((target, target_sense, source, source_sense))
        if not reverse:
            stats["nonReciprocal"] += 1
            continue
        unique_refs = {json.dumps(ref, sort_keys=True): ref for ref in [*provenance, *reverse]}
        connections.append({
            "sourceWordId": source,
            "sourceWordVersion": words[source]["version"],
            "sourceMeaningId": source_sense,
            "targetWordId": target,
            "targetWordVersion": words[target]["version"],
            "targetMeaningId": target_sense,
            "type": "SYNONYM",
            "dictionaryRefs": [unique_refs[key] for key in sorted(unique_refs)],
        })
    stats["connections"] = len(connections)
    return connections, dict(stats)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    manifest = args.manifest.read_bytes()
    connections, stats = extract(args.input, manifest)
    if not connections:
        parser.exit(1, "No unambiguous reciprocal synonyms found.\n")
    with args.input.open("rb") as source:
        source_hash = hashlib.file_digest(source, "sha256").hexdigest()
    result = {
        "schemaVersion": 1,
        "sourceSha256": source_hash,
        "manifestSha256": hashlib.sha256(manifest).hexdigest(),
        "policy": "reciprocal-section-3-unique-part-of-speech-sense-v1",
        "stats": stats,
        "connections": connections,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8", newline="\n") as output:
        json.dump(result, output, ensure_ascii=False, separators=(",", ":"))
        output.write("\n")
    print(json.dumps(stats))


if __name__ == "__main__":
    main()
