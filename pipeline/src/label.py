"""Read the text of a Korean food label (Phase 4): pasted, or OCR'd from a photo.

A package's back panel says more than the maker's report to MFDS. Besides the
원재료명 list it prints

    계란, 우유, 대두, 밀, 돼지고기 … 함유      allergen declaration (식품 등의 표시기준)
    이 제품은 메밀, 땅콩 … 같은 제조시설에서 제조   shared facility: cross-contact, never "contains"
    품목보고번호 : 19760342001153               exact join to C002/C006

`read_label` splits the text into those parts; `assess_label` runs the 원재료명
through the usual parser and ontology and adds one item per declared allergen,
so a declared 돼지고기 is 회피 even when the list itself names only opaque
categories (복합조미식품, 소스류). Shared-facility statements are kept verbatim
and never assessed.
"""
import re
import unicodedata
from dataclasses import dataclass, field, replace
from typing import List, Optional, Tuple

from src.judge import GAP, NOTE, POSSIBLE, VIOLATION, Assessed, assess
from src.ontology import MANDATORY_ALLERGENS
from src.parser import CLOSE, OPEN, Item, _is_origin, normalize_key, parse, split_top

# Legal allergen names as printed in the …함유 box → an ontology key that
# resolves exactly. 조개류 is printed as 조개류(굴, 전복, 홍합 포함).
DECLARED = {
    "알류": "계란", "난류": "계란", "가금류": "계란", "알류(가금류)": "계란", "계란": "계란",
    "달걀": "계란", "우유": "우유", "메밀": "메밀", "땅콩": "땅콩", "대두": "대두",
    "밀": "밀", "고등어": "고등어", "게": "게", "새우": "새우", "돼지고기": "돼지고기",
    "복숭아": "복숭아", "토마토": "토마토", "아황산류": "아황산나트륨", "아황산염": "아황산나트륨",
    "이산화황": "아황산나트륨", "호두": "호두", "닭고기": "닭고기", "쇠고기": "쇠고기",
    "소고기": "쇠고기", "오징어": "오징어", "조개류": "조개", "굴": "조개", "전복": "조개",
    "홍합": "조개", "잣": "잣",
}
# 알레르기 유발물질 / 알레르기성분 (비스코프) / 알레르기 정보 (누텔라)
ALLERGY_HEADER_RE = re.compile(r"알레르기\s*(?:유발\s*)?(?:물질|성분|원료|정보)?\s*(?:표시)?\s*[:：]?")
CROSS_CONTACT_RE = re.compile(r"제조\s*시설|같은\s*시설|혼입")   # "…와 같은 시설에서 제조하고 있습니다"
INTRO_RE = re.compile(r"[이본]\s*제품은")
REPORT_HEADER_RE = re.compile(r"품목\s*(?:제조)?\s*보고\s*번호\s*[:：]?")
REPORT_NO_RE = re.compile(r"(\d[\d\-]{8,18}\d)(?:\s*\([^()]{0,12}\))?")   # 19760342001153(안양)
INGREDIENTS_HEADER_RE = re.compile(
    r"원\s*재\s*료\s*명?(?:\s*및\s*(?:그\s*)?함\s*량)?\s*[:：]")
# Other label fields: each ends the 원재료명 block or the report-number run
FIELD_RE = re.compile(
    r"(?:제\s*품\s*명|식\s*품\s*유\s*형|내\s*용\s*량|소비\s*기한|유통\s*기한|보관\s*방법|"
    r"제\s*조\s*원|판\s*매\s*원|제\s*조\s*사|수\s*입\s*원|업\s*소\s*명|소\s*재\s*지|포장\s*재질|"
    r"반품\s*및\s*교환|영양\s*정보|원\s*산\s*지)\s*[:：]?")


@dataclass
class LabelRead:
    text: str                                   # the whole text as given
    ingredients: str = ""                       # 원재료명, declaration and cross-contact removed
    declared: List[str] = field(default_factory=list)       # allergen names, label order
    declared_raw: str = ""                      # the declaration as printed
    cross_contact: List[str] = field(default_factory=list)  # shared-facility sentences, verbatim
    report_numbers: List[str] = field(default_factory=list) # digits only, label order


def _clean(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip(" ,.:：/")


def _top_level_finds(s: str, word: str) -> List[int]:
    """Start offsets of `word` outside any brackets (건조효모(아연함유) is not a declaration).

    Only closed pairs of the same kind count: a bracket that never closes
    (an OCR misread) would otherwise hide every 함유 after it.
    """
    opened, stack = [0] * (len(s) + 1), []
    for i, ch in enumerate(s):
        if ch in OPEN:
            stack.append(i)
        elif ch in CLOSE:
            match = OPEN[CLOSE.index(ch)]
            for k in range(len(stack) - 1, -1, -1):
                if s[stack[k]] == match:
                    opened[stack[k]] += 1
                    opened[i] -= 1
                    del stack[k:]       # opens skipped over never closed
                    break
    out, depth = [], 0
    for i in range(len(s)):
        depth += opened[i]
        if depth == 0 and s.startswith(word, i):
            out.append(i)
    return out


def _declared_name(term: str) -> Optional[str]:
    k = normalize_key(term)
    if k in DECLARED:
        return k
    head = normalize_key(re.sub(r"[(\[{].*", "", term))   # 조개류(굴, 홍합 포함) → 조개류
    return head if head in DECLARED else None


def _cut_declaration(s: str) -> Tuple[str, List[str], str]:
    """Remove the `…함유` allergen declaration from `s`.

    Walks back from 함유 over comma-separated legal allergen names, so a
    declaration printed straight after the list ("…, 정제소금, 밀, 대두 함유")
    leaves 정제소금 in the list.
    """
    for pos in reversed(_top_level_finds(s, "함유")):
        start = max(s.rfind(ch, 0, pos) for ch in ".\n:：") + 1
        terms = split_top(s[start:pos])
        names: List[str] = []
        while terms and _declared_name(terms[-1]):
            names.insert(0, _declared_name(terms.pop()))
        if not names and terms:
            # no comma before the box: "…, 천연향료 토마토 함유", "…나트륨) 계란함유"
            m = re.search(r"[\s)\]}|]([^\s)\]}|]+)\s*$", s[start:pos])
            if m and _declared_name(m.group(1)):
                cut, end = start + m.start(1), pos + len("함유")
                return s[:cut] + s[end:], [_declared_name(m.group(1))], _clean(s[cut:end])
        if not names:
            continue
        # where the declaration begins: just after the last ingredient that stays
        cut = start
        if terms:
            tail = s[start:pos]
            n_kept = len(terms)
            depth, commas = 0, 0
            for i, ch in enumerate(tail):
                if ch in OPEN:
                    depth += 1
                elif ch in CLOSE:
                    depth = max(0, depth - 1)
                elif ch == "," and depth == 0:
                    commas += 1
                    if commas == n_kept:
                        cut = start + i + 1
                        break
        end = pos + len("함유")
        raw = _clean(s[cut:end])
        return s[:cut] + s[end:], names, raw
    return s, [], ""


def _cut_allergy_header(s: str) -> Tuple[str, List[str], str]:
    """'알레르기 유발물질: 밀, 대두, 우유' printed without 함유 (to the end of the line)."""
    m = ALLERGY_HEADER_RE.search(s)
    if not m:
        return s, [], ""
    end = s.find("\n", m.end())
    end = len(s) if end < 0 else end
    terms = split_top(s[m.end():end].rstrip(" ."))
    names = [_declared_name(t) for t in terms]
    if not names or not all(names):
        return s[:m.start()] + s[m.end():], [], ""      # drop the header, keep the text
    return s[:m.start()] + s[end:], names, _clean(s[m.start():end])


def _cut_cross_contact(s: str) -> Tuple[str, List[str]]:
    found = []
    while True:
        m = CROSS_CONTACT_RE.search(s)
        if not m:
            return s, found
        start = max(s.rfind(ch, 0, m.start()) for ch in ".\n") + 1
        # "이 제품은" starts the sentence even when no full stop precedes it
        intro = s.rfind("이 제품은", start, m.start())
        wrapped = False
        if intro < 0:
            # a sentence wrapped over several lines (OCR keeps the line breaks)
            back = max(s.rfind(".", 0, m.start()) + 1, m.start() - 200)
            intros = list(INTRO_RE.finditer(s, back, m.start()))
            intro, wrapped = (intros[-1].start(), True) if intros else (-1, False)
        start = intro if intro >= 0 else start
        stop = s.find(".", m.end(), m.end() + 80) if wrapped else -1
        ends = [stop] if stop >= 0 else [i for i in (s.find(".", m.end()), s.find("\n", m.end())) if i >= 0]
        end = min(ends) + 1 if ends else len(s)
        found.append(_clean(s[start:end]))
        s = s[:start] + s[end:]


def _cut_report_numbers(s: str) -> Tuple[str, List[str]]:
    numbers = []
    while True:
        m = REPORT_HEADER_RE.search(s)
        if not m:
            return s, numbers
        nxt = FIELD_RE.search(s, m.end())
        stop = nxt.start() if nxt else len(s)
        run = s[m.end():stop]
        last = 0
        for n in REPORT_NO_RE.finditer(run):
            gap = run[last:n.start()]
            # factory names or brackets between numbers are fine; a new sentence is not
            if numbers and last and re.search(r"[.。]\s*[가-힣]{3,}", gap):
                break
            numbers.append(n.group(1).replace("-", ""))
            last = n.end()
        s = s[:m.start()] + s[m.end() + last:]


def _ingredient_block(s: str) -> str:
    m = INGREDIENTS_HEADER_RE.search(s)
    if not m:
        return s
    nxt = FIELD_RE.search(s, m.end())
    return s[m.end():nxt.start() if nxt else len(s)]


def read_label(text: str) -> LabelRead:
    """Split label text into 원재료명, allergen declaration, cross-contact and report numbers.

    Text without a 원재료명 header is taken as the ingredient list itself
    (the "paste the ingredients" case).
    """
    s = unicodedata.normalize("NFKC", text or "").replace("\r", "")
    out = LabelRead(text=text or "")
    s, out.report_numbers = _cut_report_numbers(s)
    s, out.cross_contact = _cut_cross_contact(s)
    # a package with several components prints one declaration each
    names, raws = [], []
    while True:
        s, found, raw = _cut_declaration(s)
        if not found:
            break
        names, raws = found + names, [raw] + raws
    if names:
        s = ALLERGY_HEADER_RE.sub("", s)        # headings left in front of a cut …함유
    else:
        s, names, raw = _cut_allergy_header(s)
        raws = [raw] if raw else []
    out.declared, out.declared_raw = list(dict.fromkeys(names)), " / ".join(raws)
    block = _ingredient_block(s)
    # a line break is layout, not a separator; normalize_key drops the space
    out.ingredients = _clean(block.replace("\n", " "))
    return out


@dataclass(frozen=True)
class LabelAssessed:
    items: List[Assessed]      # 원재료명 items first (label order), then declared allergens
    declared_from: int         # index of the first declared-allergen item


COMPONENT_RE = re.compile(r"^\s*([^,:()\[\]{}]{1,15})\s*[:：]\s*")   # "면: …", "누텔라: …"


def _components(ingredients: str) -> str:
    """'면: 소맥분, … / 액상스프: 간장, …' → one list: the component names are headings, not ingredients."""
    def heading_off(p: str) -> str:
        m = COMPONENT_RE.match(p)
        # 밀:미국산 at the start is an origin note, not a heading
        return p[m.end():] if m and not _is_origin(p[m.end():].split(",")[0]) else p
    # only a spaced " / " separates components; "외국산/호주산" or "/800 g 당" stay
    return ", ".join(heading_off(p) for p in split_top(ingredients.replace(" / ", "\x1f"), "\x1f"))


# Policy (2026-10-30, user decision): a Korean label must declare the mandatory
# allergens it contains (…함유), so an ingredient we can't check doesn't leave a
# mandatory allergen open: if the label doesn't declare it, that gap is a note. 돼지고기 is
# one of them, so the pork rule follows it too (user decision 2026-10-30); halal doesn't.
# The same goes for "may contain" (젤라틴, 치킨향분말 for pork): pork gelatin must be
# declared as 돼지고기, so an undeclared one isn't pork (user decision 2026-10-30).
# A model's description (src.learn) is outranked by the box too: if it says "contains
# milk" and the box doesn't declare milk, the box wins. Our own entries still decide:
# 우유 in the list is milk whatever the box says (it may have been misread).
UNDECLARED_NOTE = "not in our ingredient list; the label's allergen box doesn't declare this allergen"
UNDECLARED_POSSIBLE_NOTE = "source not stated, but the label's allergen box doesn't declare this allergen"
UNDECLARED_LEARNED_NOTE = "the label's allergen box doesn't declare this allergen"
_UNDECLARED_RULES = {f"allergen:{a}" for a in MANDATORY_ALLERGENS} | {"pork"}
_UNDECLARED = {GAP: UNDECLARED_NOTE, POSSIBLE: UNDECLARED_POSSIBLE_NOTE, VIOLATION: UNDECLARED_LEARNED_NOTE}


def _undeclared(a: Assessed, learned) -> Assessed:
    def softened(h):
        if h.rule not in _UNDECLARED_RULES or h.level not in _UNDECLARED:
            return False
        return h.level != VIOLATION or h.via.split(" (")[0] in learned
    hits = tuple(replace(h, level=NOTE, reason=_UNDECLARED[h.level]) if softened(h) else h for h in a.hits)
    return replace(a, hits=hits) if hits != a.hits else a


def unknown_items(read: LabelRead, onto) -> List[Tuple[str, str]]:
    """원재료명 items the ontology can't resolve at all (not even a risk root), as (key, raw).
    An item with a bracket list is judged by its components, so it isn't one."""
    out = {}

    def walk(item):
        k = normalize_key(item.key)
        if k and not item.inner and not onto.resolve(item):
            out.setdefault(k, item.raw)
        for child in item.inner:
            walk(child)

    for top in parse(_components(read.ingredients)):
        walk(top)
    return list(out.items())


def assess_label(read: LabelRead, rules, onto=None) -> LabelAssessed:
    learned = getattr(onto, "learned", set())
    items = [_undeclared(a, learned) for a in assess(parse(_components(read.ingredients)), rules, onto)]
    declared = [Item(raw=n, name=n, key=DECLARED[n]) for n in read.declared]
    return LabelAssessed(items + assess(declared, rules, onto), len(items))
