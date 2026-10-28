"""Parser tests. Inputs are real C002 RAWMTRL_NM strings unless noted.

    cd pipeline
    python -m unittest discover -s tests
"""
import unittest
from src.parser import parse, keys, normalize_key, split_top


def flat(raw):
    return [(it.key, it.depth) for top in parse(raw) for it in top.walk()]


class SplitTest(unittest.TestCase):
    def test_comma_inside_parens_is_not_a_separator(self):
        self.assertEqual(split_top("가공유지, 천연향료(Orange, sweet), 천연향료(Lime)"),
                         ["가공유지", "천연향료(Orange, sweet)", "천연향료(Lime)"])

    def test_unbalanced_close_paren_does_not_break_split(self):
        self.assertEqual(split_top("설탕), 소금, 물"), ["설탕)", "소금", "물"])


class ParseTest(unittest.TestCase):
    def test_flat_list_keeps_order(self):
        self.assertEqual(keys(parse("밀가루, 정제수, 타피오카전분, 가시오갈피분말, 알카리제, 정제염")),
                         ["밀가루", "정제수", "타피오카전분", "가시오갈피분말", "알카리제", "정제염"])

    def test_sub_ingredients_and_origin(self):
        items = parse("정제수, 밀가루(밀:미국산), 유화제(대두레시틴, 글리세린)")
        self.assertEqual(flat("정제수, 밀가루(밀:미국산), 유화제(대두레시틴, 글리세린)"),
                         [("정제수", 0), ("밀가루", 0), ("밀", 1),
                          ("유화제", 0), ("대두레시틴", 1), ("글리세린", 1)])
        self.assertEqual(items[1].inner[0].origin, ["미국산"])
        self.assertEqual(items[1].origin, [])

    def test_plain_origin_paren(self):
        it = parse("돼지고기(국산)")[0]
        self.assertEqual((it.key, it.origin, it.inner), ("돼지고기", ["국산"], []))

    def test_english_name_is_a_note_not_two_ingredients(self):
        it = parse("천연향료(Pepper, black), 잔탄검")[0]
        self.assertEqual((it.key, it.notes, it.inner), ("천연향료", ["Pepper, black"], []))

    def test_fema_code_and_function_class_brackets_are_notes(self):
        a, b = parse("프로필렌글리콜[2940], 폴리소르베이트[유화제]")
        self.assertEqual((a.key, a.notes), ("프로필렌글리콜", ["2940"]))
        self.assertEqual((b.key, b.notes, b.inner), ("폴리소르베이트", ["유화제"], []))

    def test_fortification_note(self):
        it = parse("건조효모(아연함유)")[0]
        self.assertEqual((it.key, it.notes), ("건조효모", ["아연함유"]))

    def test_alternatives(self):
        it = parse("유채유 또는 카놀라유")[0]
        self.assertEqual(it.alternatives, ["유채유", "카놀라유"])
        self.assertIn("카놀라유", keys([it]))

    def test_raw_text_is_preserved(self):
        it = parse("밀가루(밀:미국산)")[0]
        self.assertEqual(it.raw, "밀가루(밀:미국산)")

    def test_empty(self):
        self.assertEqual(parse(""), [])
        self.assertEqual(parse("  "), [])


class FormAnnotationTest(unittest.TestCase):
    def test_anhydrous_is_a_note(self):
        [it] = parse("구연산(무수)")
        self.assertEqual((it.key, it.inner, it.notes), ("구연산", [], ["무수"]))


class LabelDecorationTest(unittest.TestCase):
    """Package labels decorate names more than the MFDS reports do (real labels, 2026-10-23)."""

    def test_origins_inside_a_list(self):
        [top] = parse("바나나농축과즙(바나나농축퓨레:인도산, 코스타리카산)")
        [puree] = top.inner
        self.assertEqual((puree.key, puree.origin), ("바나나농축퓨레", ["인도산", "코스타리카산"]))
        [mint] = parse("페퍼민트 100 % (폴란드산, 불가리아산, 이집트산, 세르비아산)")
        self.assertEqual((mint.key, mint.inner, len(mint.origin)), ("페퍼민트", [], 4))

    def test_origin_separators(self):
        self.assertEqual(flat("팜유/말레이시아, 변성전분/태국산"), [("팜유", 0), ("변성전분", 0)])
        [top] = parse("소고기(외국산/호주산, 미국산, 뉴질랜드산 등) 85.98 %")
        self.assertEqual((top.key, top.inner), ("소고기", []))
        [top] = parse("가공유지(팜에스테르화유(팜유;말레이시아산))")
        self.assertEqual(keys([top]), ["가공유지", "팜에스테르화유", "팜유"])

    def test_origin_then_list(self):
        [top] = parse("곡류가공품(영국산; 귀리분말, 설탕, 정제소금)")
        self.assertEqual((top.origin, [i.key for i in top.inner]), (["영국산"], ["귀리분말", "설탕", "정제소금"]))

    def test_percent_count_leading_origin(self):
        self.assertEqual(flat("헤이즐넛 13%, 향료 2종, 국산 원유 100%, 쌀(외국산) 48.6 %"),
                         [("헤이즐넛", 0), ("향료", 0), ("원유", 0), ("쌀", 0)])

    def test_grades_amounts_and_latin_names_are_notes(self):
        [milk] = parse("국산 원유 100%(체세포수 기준 1급, 세균수 기준 1급A)")
        self.assertEqual((milk.key, milk.inner), ("원유", []))
        [lab] = parse("유산균(S. thermophilus, L. bulgaricus, LGG유산균) 4,000억 CFU 이상/800 g 당")
        self.assertEqual((lab.key, [i.key for i in lab.inner]), ("유산균", ["LGG유산균"]))

    def test_thousands_comma_does_not_split(self):
        self.assertEqual(split_top("유산균 4,000억 CFU, 설탕"), ["유산균 4,000억 CFU", "설탕"])
        self.assertEqual(split_top("비타민1,2,3"), ["비타민1", "2", "3"])

    def test_variant_number_is_only_a_fallback(self):
        [it] = parse("변성전분1")
        self.assertEqual((it.key, it.alternatives), ("변성전분1", ["변성전분"]))
        [it] = parse("콘그릿스3호")
        self.assertEqual(it.alternatives, ["콘그릿스"])
        [it] = parse("비타민B1")
        self.assertEqual(it.alternatives, [])

    def test_flavour_name_is_a_note(self):
        [it] = parse("향료(바닐린향)")
        self.assertEqual((it.inner, it.notes), ([], ["바닐린향"]))
        [it] = parse("정제소금(함수(국산))")
        self.assertEqual(it.inner, [])


class NormalizeTest(unittest.TestCase):
    def test_dot_between_hangul(self):
        self.assertEqual(normalize_key("과.채가공품"), "과채가공품")

    def test_whitespace_and_marks(self):
        self.assertEqual(normalize_key("골드 카무트® 브랜드 밀"), "골드카무트브랜드밀")
        self.assertEqual(normalize_key("비타민 E"), "비타민E")

    def test_chemical_names_untouched(self):
        self.assertEqual(normalize_key("L-글루탐산나트륨"), "L-글루탐산나트륨")
        self.assertEqual(normalize_key("2-메틸치오-3(5/6)-메틸피라진"), "2-메틸치오-3(5/6)-메틸피라진")


if __name__ == "__main__":
    unittest.main()
