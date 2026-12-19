import unittest

from export_related import related


KNOWN = {"happy", "unhappy", "cheerful", "sad", "happiness", "unhappiness", "happily", "happier", "try", "go",
         "bank", "bank account", "savings account", "account", "tab", "tally", "action", "take action", "take", "act", "perform"}


def thesaurus(body):
    return f'<section class="x" data-section-index="3"><div class="p10"><br>{body}</div></section>'


def heading(label):
    return f'<div class="w"><span><u><b>{label} </b></u></span></div>'


ANTONYM = "<br><br><i><b>&bull; Từ trái nghĩa</b></i>: "


class RelatedTests(unittest.TestCase):
    def test_separates_synonyms_antonyms_and_family_by_part_of_speech(self):
        html = thesaurus(heading("happy (adj)") + "cheerful (informal), happy, joyous" + ANTONYM + "sad")
        html += '''<section data-section-index="4"><h4>Family word</h4>
            <p><span><i>danh từ</i> </span><br><a href="happiness">happiness</a> [ˈhæpinəs] <a href="happiness_s"><img_s></img_s></a>
            <br><a href="unhappiness">≠unhappiness</a></p><p><i>trạng từ</i><a href="happily">happily</a></p>
            <div class="collocate"><h4>Compare</h4><p><i>so sánh</i><a href="happier">happier</a></p>
            <h4>Derivation</h4><p><a href="happily">happily</a></p></div></section>'''
        self.assertEqual(related(html, "happy", KNOWN), {
            "SYNONYM": [["adjective", ["cheerful"]]],
            "ANTONYM": [["adjective", ["sad"]]],
            "WORD_FAMILY": [["noun", ["happiness", "unhappiness"]], ["adverb", ["happily"]]],
        })

    def test_rejoins_phrases_broken_over_two_lines(self):
        html = thesaurus(heading("account (n)") + "bank<br><br>account, savings account<br><br>tab (US, informal), tally")
        self.assertEqual(related(html, "account", KNOWN), {
            "SYNONYM": [["noun", ["bank account", "savings account", "tab", "tally"]]],
        })

    def test_keeps_a_single_synonym_that_is_not_part_of_a_phrase(self):
        html = thesaurus(heading("go (n)") + "try<br><br>action, tally")
        self.assertEqual(related(html, "go", KNOWN), {"SYNONYM": [["noun", ["try", "action", "tally"]]]})

    def test_ignores_other_sections_and_entries_without_data(self):
        self.assertEqual(related('<section data-section-index="2">happy, sad</section>', "x", KNOWN), {})
        self.assertEqual(related(thesaurus(heading("x (n)") + "unlisted"), "x", KNOWN), {})


if __name__ == "__main__":
    unittest.main()
