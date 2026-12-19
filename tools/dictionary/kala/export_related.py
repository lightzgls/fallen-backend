"""Export KALA's synonyms, antonyms and word families for the word detail screen.

Unlike export_synonyms.py, which keeps only links it can tie to one meaning, this keeps every
word KALA lists, grouped by part of speech. The database is opened read-only.
"""

import argparse
from collections import Counter
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3

from export_synonyms import ANTONYM, HEADINGS, text
from lexical import Node, Tree, normalize_key, part_of_speech


SECTION = re.compile(r'''<section\b[^>]*data-section-index\s*=\s*['"]?([34])\b[^>]*>(.*?)</section>''', re.I | re.S)
TERM = re.compile(r"[A-Za-z][A-Za-z '\-]*")
NOTE = re.compile(r"\s*\([^()]*\)")
FAMILIES = {"family word", "changing", "derivation"}


def terms(line):
    """The words of one comma-separated thesaurus line, without notes such as "(informal)"."""
    # A comma inside a note does not separate words: "tab (US, informal), tally".
    found = [normalize_key(item) for item in NOTE.sub("", line).split(",")]
    return [item for item in found if TERM.fullmatch(item)]


def thesaurus(body, known):
    """(type, part of speech, words) for each heading of section 3."""
    headings = list(HEADINGS.finditer(body))
    for index, heading in enumerate(headings):
        label = re.search(r"\(([^()]+)\)\s*$", text(heading[1]))
        pos = part_of_speech(label[1]) if label else "other"
        end = headings[index + 1].start() if index + 1 < len(headings) else len(body)
        found = {"SYNONYM": [], "ANTONYM": []}
        broken = None
        for line in filter(str.strip, text(body[heading.end():end]).splitlines()):
            antonym = ANTONYM.match(line)
            words = terms(line[antonym.end():] if antonym else line)
            if antonym:
                broken = None
                found["ANTONYM"] += words
                continue
            # KALA breaks some phrases over two lines: "bank" then "account, checking account".
            if broken and words and f"{broken} {words[0]}" in known:
                found["SYNONYM"].pop()
                words[0] = f"{broken} {words[0]}"
            found["SYNONYM"] += words
            broken = words[0] if len(words) == 1 and "," not in line else None
        for kind, words in found.items():
            yield kind, pos, words


def family(body):
    """("WORD_FAMILY", part of speech, words) for each group of section 4, without tenses or plurals."""
    heading = ""

    def walk(node):
        nonlocal heading
        for child in node.children:
            if not isinstance(child, Node):
                continue
            if child.tag == "h4":
                heading = normalize_key(child.text())
            elif child.tag == "p" and heading in FAMILIES:
                label = next((item.text() for item in descendants(child) if item.tag == "i"), "")
                words = [
                    normalize_key(link.text()).lstrip("≠ ")
                    for link in descendants(child)
                    if link.tag == "a" and not link.attrs.get("href", "").endswith("_s")
                ]
                yield "WORD_FAMILY", part_of_speech(label), [word for word in words if TERM.fullmatch(word)]
            else:
                yield from walk(child)

    yield from walk(Tree(body).root)


def descendants(node):
    for child in node.children:
        if isinstance(child, Node):
            yield child
            yield from descendants(child)


def related(html, spelling, known):
    """{type: [[part of speech, [word, ...]], ...]}; every listed word is itself a KALA entry."""
    result = {}
    for section, body in SECTION.findall(html):
        for kind, pos, words in thesaurus(body, known) if section == "3" else family(body):
            groups = result.setdefault(kind, {})
            group = groups.setdefault(pos, [])
            group += [word for word in words if word in known and word != normalize_key(spelling)]
    for groups in result.values():
        # An unlabelled group often repeats words KALA also lists under their part of speech.
        labelled = {word for pos, words in groups.items() if pos != "other" for word in words}
        if "other" in groups:
            groups["other"] = [word for word in groups["other"] if word not in labelled]
    return {
        kind: kept
        for kind, groups in result.items()
        if (kept := [[pos, list(dict.fromkeys(words))] for pos, words in groups.items() if words])
    }


def extract(database):
    entries, stats = {}, Counter()
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        known = {normalize_key(word) for (word,) in db.execute("SELECT word FROM av")}
        for spelling, html in db.execute("SELECT word, entry_html FROM av WHERE entry_html LIKE '%data-section-index=%'"):
            found = related(html, spelling, known)
            if found:
                entries[spelling] = found
            for kind, groups in found.items():
                stats[kind + " entries"] += 1
                stats[kind + " links"] += sum(len(words) for _, words in groups)
    return dict(sorted(entries.items())), dict(sorted(stats.items()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="decrypted KALA dictionary-full.sqlite")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    entries, stats = extract(args.input)
    if not entries:
        parser.exit(1, "No related words found.\n")
    with args.input.open("rb") as source:
        source_hash = hashlib.file_digest(source, "sha256").hexdigest()
    result = {
        "schemaVersion": 1,
        "sourceSha256": source_hash,
        "policy": "sections-3-and-4-kala-headwords-v1",
        "stats": stats,
        "entries": entries,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8", newline="\n") as output:
        json.dump(result, output, ensure_ascii=False, separators=(",", ":"))
        output.write("\n")
    print(json.dumps(stats))


if __name__ == "__main__":
    main()
