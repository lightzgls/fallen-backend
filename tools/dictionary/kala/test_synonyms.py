import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from export_synonyms import extract, synonym_groups


def section(word, pos, synonyms, antonym=""):
    return f'<section data-section-index="3"><div class="w">{word} ({pos})</div>{synonyms}<br><b>• Từ trái nghĩa</b>: {antonym}</section>'


class SynonymTests(unittest.TestCase):
    def test_ignores_antonyms_other_sections_scripts_and_malformed_headings(self):
        html = section("brave", "adj", "bold (formal), courageous<script>evil</script>", "cowardly")
        html += '<section data-section-index="4"><div class="w">brave (adj)</div>bravery</section>'
        html += section("wrong", "adj", "fearless")
        self.assertEqual(list(synonym_groups(html, "brave")), [("adjective", "bold"), ("adjective", "courageous")])

    def test_requires_reciprocal_links_and_unambiguous_senses_of_the_same_pos(self):
        names = ["brave", "bold", "fearless", "bright", "shiny"]
        words = [{
            "wordId": name, "spelling": name, "version": 2, "active": True,
            "otherSpellings": [],
            "meanings": [{"id": name + "-adj", "partOfSpeech": "adjective", "text": name}],
            "dictionaryRefs": [{"sourceId": "kala", "sourceEntryId": "av:" + name, "sourceVersion": "9.5.2"}],
        } for name in names]
        words[0]["meanings"].append({"id": "brave-verb", "partOfSpeech": "verb", "text": "face"})
        words[3]["meanings"].append({"id": "bright-other", "partOfSpeech": "adjective", "text": "intelligent"})
        with tempfile.TemporaryDirectory() as temp:
            database = Path(temp) / "source.sqlite"
            with sqlite3.connect(database) as db:
                db.execute("CREATE TABLE av(word TEXT, entry_html TEXT)")
                db.executemany("INSERT INTO av VALUES (?, ?)", [
                    ("brave", section("brave", "adj", "bold, fearless", "shiny")),
                    ("bold", section("bold", "adj", "brave")),
                    ("bright", section("bright", "adj", "shiny")),
                    ("shiny", section("shiny", "adj", "bright, brave")),
                ])
            db.close()
            connections, report = extract(database, json.dumps({"words": words}).encode())
        self.assertEqual({(c["sourceWordId"], c["targetWordId"]) for c in connections}, {("brave", "bold"), ("bold", "brave")})
        self.assertEqual(connections[0]["sourceMeaningId"], "bold-adj")
        self.assertEqual(connections[0]["targetWordVersion"], 2)
        self.assertEqual(len(connections[0]["dictionaryRefs"]), 2)
        self.assertGreater(report["ambiguousSense"], 0)
        self.assertGreater(report["nonReciprocal"], 0)


if __name__ == "__main__":
    unittest.main()
