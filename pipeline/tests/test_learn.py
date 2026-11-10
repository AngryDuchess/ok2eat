import tempfile
import unittest
from pathlib import Path
from unittest import mock

from src import check, learn
from src.judge import ALL_RULES, AVOID, CAUTION, SAFE, UNVERIFIED, Profile, aggregate
from src.label import assess_label, read_label, unknown_items
from src.ontology import Ontology

TEXT = "원재료명: 정제수, 설탕, 크림익스트랙트, 모링가잎, 전지분골드, 혼합제제(구연산)"


def row(name, **kw):
    base = {"name": name, "known": True, "en": "", "kind": "ingredient", "animal": "no", "pork": "no",
            "alcohol": "no", "vegetarian": "yes", "vegan": "yes", "halal": "none_known",
            "allergens": [], "source": ""}
    return {**base, **kw}


ANSWER = [
    row("크림익스트랙트", en="cream extract", animal="dairy", vegan="no", allergens=["milk"],
        source="Concentrated flavour made from cream."),
    row("모링가잎", en="moringa leaf", source="Dried leaves of the moringa tree."),
    row("전지분골드", known=False),
]


class LearnTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)   # cleanups run last-in first-out: after the dbs close
        self.path = Path(self.dir.name) / "learned.db"
        self.onto = Ontology()
        self.learned = learn.Learned(self.path)
        self.addCleanup(self.learned.db.close)
        self.answers = {a["name"]: a for a in ANSWER}
        self.generate = mock.patch.object(learn, "generate", side_effect=self.reply).start()
        self.addCleanup(mock.patch.stopall)

    def reply(self, parts, schema, model, key, budget, search=False):
        text = parts[0]["text"]
        if search:   # step 1: research
            name = text.split("ingredient '", 1)[1].split("'", 1)[0]
            return {"fields": None, "text": f"{name} findings", "usage": {}, "seconds": 1.0,
                    "sources": [{"title": "spec sheet", "uri": "u"}]}
        name = text.split("Ingredient: ", 1)[1].split("\n", 1)[0]
        assert f"{name} findings" in text   # step 2 sees what step 1 found
        return {"fields": self.answers[name], "text": "", "usage": {}, "seconds": 1.0, "sources": []}

    def describe(self):
        read = read_label(TEXT)
        return self.learned.describe(unknown_items(read, self.onto), read.ingredients, self.onto, "k", 30)

    def verdict(self, profile, text=TEXT):
        return aggregate(assess_label(read_label(text), ALL_RULES, self.onto).items, profile)

    def test_only_unresolvable_items_are_sent(self):
        keys = [k for k, _ in unknown_items(read_label(TEXT), self.onto)]
        self.assertEqual(keys, ["크림익스트랙트", "모링가잎", "전지분골드"])   # not 정제수, not the listed mix

    def test_descriptions_are_judged_by_the_rules(self):
        self.assertEqual(self.verdict(Profile(vegan=True)).overall, UNVERIFIED)
        self.assertEqual(self.describe(), ["크림익스트랙트", "모링가잎"])
        self.assertEqual(self.verdict(Profile(vegan=True)).overall, AVOID)          # cream: not vegan
        # 전지분골드 wasn't recognised, so it stays a gap
        self.assertEqual(self.verdict(Profile(vegetarian=True)).overall, UNVERIFIED)

    def test_the_allergen_box_outranks_a_description(self):
        self.describe()
        # the model says cream has milk, but this label's box doesn't declare milk: the box wins
        self.assertEqual(self.verdict(Profile(allergens={"milk"})).overall, SAFE)
        self.assertEqual(self.verdict(Profile(allergens={"milk"}), TEXT + "\n우유 함유").overall, AVOID)
        # our own entries still decide: 우유 in the list is milk whatever the box says
        self.assertEqual(self.verdict(Profile(allergens={"milk"}), "정제수, 우유\n대두 함유").overall, AVOID)

    def test_stored_once_and_reloaded(self):
        self.describe()
        self.describe()
        self.assertEqual(self.generate.call_count, 6)        # two per name; the second scan needs none
        onto = Ontology()
        again = learn.Learned(self.path)
        self.addCleanup(again.db.close)
        self.assertEqual(again.load_into(onto), 2)   # unrecognised isn't loaded
        self.assertEqual(onto.lookup("모링가잎").en, "moringa leaf")
        sources, findings = again.db.execute(
            "SELECT sources, findings FROM ingredients WHERE key = '모링가잎'").fetchone()
        self.assertIn("spec sheet", sources)          # kept for the reviewer
        self.assertEqual(findings, "모링가잎 findings")

    def test_source_dependent_answer_is_caution_with_its_source(self):
        self.answers["모링가잎"] = row(
            "모링가잎", animal="source_dependent", vegetarian="uncertain", vegan="uncertain", halal="doubtful",
            source="Usually plant-based; it can also contain gelatin, and the label doesn't say which.")
        self.describe()
        v = self.verdict(Profile(vegetarian=True))
        self.assertEqual(v.overall, CAUTION)
        moringa = next(f for f in v.findings if f.raw == "모링가잎")
        self.assertEqual(moringa.severity, CAUTION)
        self.assertIn("gelatin", moringa.notes[0])

    def test_ontology_keys_win(self):
        self.assertIsNone(self.onto.learn({**{c: v for c, v in row("설탕").items() if c in learn.COLUMNS},
                                           "key": "설탕", "en": "x", "allergens": "milk", "note": "",
                                           "confidence": "medium"}))
        self.assertEqual(self.onto.lookup("설탕").allergens, ())

    def test_plain_items_become_safe(self):
        self.answers["전지분골드"] = row("전지분골드", en="whole milk powder", animal="dairy", vegan="no",
                                     allergens=["milk"])
        self.describe()
        self.assertEqual(self.verdict(Profile(avoid_alcohol=True)).overall, SAFE)

    def test_a_failed_request_leaves_the_name_for_next_time(self):
        def flaky(parts, *a, **kw):
            if "'전지분골드'" in parts[0]["text"]:
                raise learn.ReadError("busy", busy=True)
            return self.reply(parts, *a, **kw)
        self.generate.side_effect = flaky
        self.assertEqual(self.describe(), ["크림익스트랙트", "모링가잎"])
        stored = {k for (k,) in self.learned.db.execute("SELECT key FROM ingredients")}
        self.assertNotIn("전지분골드", stored)

    # review (M5): the reviewer's decisions reach the running ontology

    def values(self, **kw):
        base = {"en": "moringa leaf", "kind": "ingredient", "allergens": [], "animal": "no", "pork": "no",
                "alcohol": "no", "vegetarian": "yes", "vegan": "yes", "halal": "none_known", "note": ""}
        return {**base, **kw}

    def test_queue_lists_unreviewed_before_unrecognised(self):
        self.describe()
        q = self.learned.queue()
        self.assertEqual([r["status"] for r in q["pending"]], ["unreviewed", "unreviewed", "unrecognised"])
        self.assertEqual(q["pending"][0]["sources"], [{"title": "spec sheet", "uri": "u"}])

    def test_confirm_keeps_the_row(self):
        self.describe()
        self.assertEqual(self.learned.review(self.onto, "모링가잎", "confirm"), "")
        self.assertEqual(self.learned.queue()["reviewed"][0]["key"], "모링가잎")
        self.assertEqual(self.onto.lookup("모링가잎").en, "moringa leaf")

    def test_reject_drops_it_from_the_running_ontology(self):
        self.describe()
        self.assertEqual(self.verdict(Profile(vegan=True)).overall, AVOID)          # cream: not vegan
        self.assertEqual(self.learned.review(self.onto, "크림익스트랙트", "reject"), "")
        self.assertIsNone(self.onto.lookup("크림익스트랙트"))
        self.assertEqual(self.verdict(Profile(vegan=True)).overall, UNVERIFIED)     # a gap again
        onto = Ontology()
        self.assertEqual(self.learned.load_into(onto), 1)   # not loaded again

    def test_edit_replaces_the_values_at_once(self):
        self.describe()
        err = self.learned.review(self.onto, "모링가잎", "confirm", self.values(vegan="uncertain", note="Leaves."))
        self.assertEqual(err, "")
        self.assertEqual(self.onto.lookup("모링가잎").vegan, "uncertain")
        self.assertEqual(self.onto.lookup("모링가잎").note, "Leaves.")
        stored = self.learned.db.execute("SELECT vegan, status FROM ingredients WHERE key = '모링가잎'").fetchone()
        self.assertEqual(stored, ("uncertain", "confirmed"))

    def test_a_bad_value_keeps_the_old_entry(self):
        self.describe()
        err = self.learned.review(self.onto, "모링가잎", "confirm", self.values(vegan="maybe"))
        self.assertIn("vegan", err)
        self.assertEqual(self.onto.lookup("모링가잎").vegan, "yes")

    def test_an_unrecognised_name_is_confirmed_with_values(self):
        self.describe()
        self.assertEqual(self.verdict(Profile(vegetarian=True)).overall, UNVERIFIED)
        self.assertTrue(self.learned.review(self.onto, "전지분골드", "confirm"))
        err = self.learned.review(self.onto, "전지분골드", "confirm",
                                  self.values(en="whole milk powder", animal="dairy", vegan="no", allergens=["milk"]))
        self.assertEqual(err, "")
        self.assertEqual(self.onto.lookup("전지분골드").allergens, ("milk",))
        self.assertEqual(self.verdict(Profile(vegetarian=True)).overall, SAFE)      # no gap left


class CheckTest(unittest.TestCase):
    def test_sends_the_photos_and_the_read(self):
        answer = {"same_package": True, "flags": [], "recommendation": "approve", "reason": "matches"}
        with mock.patch.object(check, "generate", return_value={"fields": answer, "seconds": 2.0}) as g:
            out = check.check_read(["b64"], {"product_name": "새우깡", "ingredients": "소맥분"}, "m", "k", 60)
        self.assertEqual(out, {**answer, "seconds": 2.0})
        parts = g.call_args.args[0]
        self.assertEqual(parts[0], {"inline_data": {"mime_type": "image/jpeg", "data": "b64"}})
        self.assertIn("product name: 새우깡", parts[1]["text"])
        self.assertIn("maker: (none)", parts[1]["text"])


if __name__ == "__main__":
    unittest.main()
