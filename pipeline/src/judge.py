"""Decision engine (Phase 2): profile × parsed ingredients → one verdict.

    회피 (Avoid)            the label text itself shows a conflict with an active restriction
    주의 (Caution)          an identified ingredient may conflict; its source is not stated
    확인 불가 (Unverified)   no conflict found, but some ingredients could not be assessed
    안전 (Safe)             every ingredient was assessed and none conflicts — never a
                            halal certification

Every item (nested ones included) is checked against every active rule first;
only then are the results aggregated, worst first: 회피 > 주의 > 확인 불가 > 안전.
확인 불가 is an information state, not a risk level: it only wins when no
risk was found, and completeness is reported separately on every verdict.

Per item × rule the outcome is one of
    violation  the matched entry states the conflict (돼지고기 for pork, 주정 for alcohol)
    possible   a recognised ingredient with a known route to the conflict (젤라틴, 향료)
    gap        the item cannot be assessed: not recognised, only a risk root
               recognised, or an opaque category/mixture name (소스, 혼합제제)
    note       does not change the verdict (vegan 'likely', e.g. bone-char sugar)
One item gives one Finding, however many rules it triggers.
"""
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

from src.ontology import ALLERGENS, Ontology, Resolution
from src.parser import FUNCTION_CLASSES, Item, parse

AVOID, CAUTION, UNVERIFIED, SAFE, INFO = "회피", "주의", "확인 불가", "안전", "참고"

VIOLATION, POSSIBLE, GAP, NOTE = "violation", "possible", "gap", "note"
_RANK = {VIOLATION: 3, POSSIBLE: 2, GAP: 1, NOTE: 0}
SEVERITY = {VIOLATION: AVOID, POSSIBLE: CAUTION, GAP: UNVERIFIED, NOTE: INFO}

# rule -> (entry attribute, violation values, possible values, note values)
RULES = {
    "pork": ("pork", {"yes"}, {"possible"}, set()),
    "halal": ("halal", {"prohibited"}, {"doubtful"}, set()),
    "alcohol": ("alcohol", {"yes"}, {"possible"}, set()),
    "vegetarian": ("vegetarian", {"no"}, {"uncertain"}, {"likely"}),
    "vegan": ("vegan", {"no"}, {"uncertain"}, {"likely"}),
}
REASONS = {
    ("pork", VIOLATION): "pork ingredient",
    ("pork", POSSIBLE): "may be pork-derived; source not stated",
    ("halal", VIOLATION): "not permissible under halal rules",
    ("halal", POSSIBLE): "halal status depends on source, slaughter or processing, "
                         "which the label does not state",
    ("alcohol", VIOLATION): "contains alcohol",
    ("alcohol", POSSIBLE): "may contain alcohol (fermentation, carrier or preservative)",
    ("vegetarian", VIOLATION): "not vegetarian",
    ("vegetarian", POSSIBLE): "may be animal-derived; source not stated",
    ("vegetarian", NOTE): "almost always vegetarian",
    ("vegan", VIOLATION): "not vegan",
    ("vegan", POSSIBLE): "may be animal-derived; source not stated",
    ("vegan", NOTE): "almost always vegan",
}
# Policy (2026-10-08): pork-derived flavourings exist but are rare, so for the
# pork rule a flavouring is a note, not 주의. Halal still gives 주의 through its
# own rule (ethanol carriers, meat flavours).
FLAVOUR_PORK_NOTE = "flavourings are rarely pork-derived; source not stated"
# Policy (2026-10-23, user decision): a flavouring may be carried in ethanol, but what
# reaches the food is a trace, so for avoid_alcohol it is a note too. Halal keeps 주의.
FLAVOUR_ALCOHOL_NOTE = "flavourings can contain a trace of ethanol as a carrier"
GAP_UNRECOGNISED = "ingredient not recognised"
GAP_OPAQUE = "category or mixture name; its components are not reported"
GAP_PARTIAL = "only partly recognised (contains '{root}'); the rest is unknown"

NOT_CERTIFIED = "Not a halal certification: only the listed ingredients were checked."
NO_INGREDIENTS = "No ingredient list available."
INCOMPLETE = "{n} ingredient(s) could not be assessed."


# Every rule a profile can activate, in the order the export stores them
ALL_RULES = tuple(RULES) + tuple(f"allergen:{a}" for a in sorted(ALLERGENS))


@dataclass(frozen=True)
class Profile:
    """The user's restrictions. `halal` includes pork avoidance; `vegan`
    includes vegetarian. Halal judges alcohol by its own rule (주정 → 주의);
    `avoid_alcohol` is the strict ingredient-level rule (주정 → 회피)."""
    halal: bool = False
    avoid_pork: bool = False
    avoid_alcohol: bool = False
    vegetarian: bool = False
    vegan: bool = False
    allergens: frozenset = frozenset()

    def __post_init__(self):
        object.__setattr__(self, "allergens", frozenset(self.allergens))
        bad = self.allergens - ALLERGENS
        if bad:
            raise ValueError(f"unknown allergen(s) {sorted(bad)}")

    def rules(self) -> Tuple[str, ...]:
        r = []
        if self.halal or self.avoid_pork:
            r.append("pork")
        if self.halal:
            r.append("halal")
        if self.avoid_alcohol:
            r.append("alcohol")
        if self.vegetarian or self.vegan:
            r.append("vegetarian")
        if self.vegan:
            r.append("vegan")
        r += [f"allergen:{a}" for a in sorted(self.allergens)]
        return tuple(r)


@dataclass(frozen=True)
class Hit:
    rule: str          # 'pork', 'halal', 'allergen:milk', …
    level: str         # violation / possible / gap / note
    reason: str
    via: str           # 'entry key (match_type)' that produced it, '' when unrecognised


@dataclass(frozen=True)
class Finding:
    raw: str                  # the item exactly as on the label
    path: Tuple[str, ...]     # raw text of each enclosing item, outermost first
    severity: str             # 회피 / 주의 / 확인 불가 / 참고
    hits: Tuple[Hit, ...]     # one per triggered rule, worst first
    matches: Tuple[Tuple[str, str, str, str], ...]   # (entry key, match_type, matched text, confidence)
    notes: Tuple[str, ...]    # ontology notes on the matched entries (the evidence)


@dataclass(frozen=True)
class Completeness:
    items: int                # every parsed item, nested included
    recognised: int           # items matched other than by a risk root alone
    unassessed: int           # items with at least one gap for the active rules
    complete: bool            # a list was available and nothing is unassessed


@dataclass(frozen=True)
class Verdict:
    overall: str
    findings: Tuple[Finding, ...]    # worst first, then label text (order-independent)
    completeness: Completeness
    caveats: Tuple[str, ...]


def _check(rule: str, r: Resolution, onto: Ontology) -> Optional[Tuple[str, str]]:
    """(level, reason) for one rule against one match, or None when it passes."""
    e = r.entry
    opaque = r.match_type == "category" or (e.kind == "compound" and e.animal == "unknown")
    asserted = onto.asserted(r)
    partial = GAP_PARTIAL.format(root=r.matched_text)
    if rule.startswith("allergen:"):
        a = rule.split(":", 1)[1]
        if a in e.allergens:
            return VIOLATION, f"contains {a} allergen"
        if asserted is not None:
            return GAP, partial
        return (GAP, GAP_OPAQUE) if opaque else None
    attr, violation, possible, note = RULES[rule]
    v = getattr(e, attr)
    if v in violation:
        return VIOLATION, REASONS[(rule, VIOLATION)]
    if v in possible or v in note:
        if asserted is not None and attr not in asserted:
            return GAP, partial
        if rule == "pork" and e.kind == "flavor":
            return NOTE, FLAVOUR_PORK_NOTE
        if rule == "alcohol" and e.kind == "flavor":
            return NOTE, FLAVOUR_ALCOHOL_NOTE
        if v in note:
            return NOTE, REASONS[(rule, NOTE)]
        return (GAP, GAP_OPAQUE) if opaque else (POSSIBLE, REASONS[(rule, POSSIBLE)])
    return None


def _deferring(item: Item, found: List[Resolution], onto) -> set:
    """Entry keys whose own doubts give way to the item's bracket list.

    유화제(대두레시틴): a function class is not a substance; the bracket names it.
    마가린(팜유, 탈지분유): a source-dependent ingredient whose components are
    declared — and all recognised — is judged by those components (each is
    evaluated as its own item). A bare 마가린 keeps its doubt.
    """
    if not item.inner:
        return set()
    declared = _listed(item, onto)
    return {r.entry.key for r in found
            if r.entry.key in FUNCTION_CLASSES
            or (declared and r.entry.animal == "source_dependent")}


def _listed(item: Item, onto) -> bool:
    """The item's bracket names its components and every one is recognised."""
    return bool(item.inner) and all(any(r.match_type != "root" for r in onto.resolve(i)) for i in item.inner)


@dataclass(frozen=True)
class Assessed:
    """One item checked against a set of rules, before any profile is applied.

    Each rule is evaluated on its own, so assessing every rule once and
    filtering later (the web app does this) equals assessing the profile's rules.
    """
    raw: str
    path: Tuple[str, ...]
    hits: Tuple[Hit, ...]     # every rule that did not pass, in rule order
    matches: Tuple[Tuple[str, str, str, str], ...]
    notes: Tuple[str, ...]
    recognised: bool          # matched other than by a risk root alone


def _evaluate(item: Item, resolved: List[Resolution], path: Tuple[str, ...], rules,
              onto) -> Assessed:
    found = [r for r in resolved
             # 폴리소르베이트[유화제]: a bracketed function class labels the substance
             if not (r.match_type == "note" and r.entry.key in FUNCTION_CLASSES)]
    defer = _deferring(item, found, onto)
    # Policy (2026-10-23): a mixture or category whose components are listed —
    # 달콤조청[물엿, 설탕, …], 복합조미식품[정제소금] — is judged by those components
    # (each is its own item, and an unknown one is its own gap); its name alone is
    # no longer a gap. Conflicts the name itself states still count.
    listed = bool(item.inner)
    hits = []
    for rule in rules:
        if not found:
            if not listed:
                hits.append(Hit(rule, GAP, GAP_UNRECOGNISED, ""))
            continue
        best = None
        for r in found:
            out = _check(rule, r, onto)
            if out is None:
                continue
            if r.entry.key in defer and out[0] != VIOLATION:
                continue
            if listed and out == (GAP, GAP_OPAQUE):
                continue
            if best is None or _RANK[out[0]] > _RANK[best.level]:
                best = Hit(rule, out[0], out[1], f"{r.entry.key} ({r.match_type})")
        if best:
            hits.append(best)
    return Assessed(
        raw=item.raw, path=path, hits=tuple(hits),
        matches=tuple((r.entry.key, r.match_type, r.matched_text, r.confidence) for r in found),
        notes=tuple(dict.fromkeys(r.entry.note for r in found if r.entry.note)),
        recognised=any(r.match_type != "root" for r in resolved),
    )


def assess(items: List[Item], rules, onto: Optional[Ontology] = None) -> List[Assessed]:
    """Every item, nested ones included (label order), checked against `rules`."""
    onto = onto or _default_ontology()
    out = []

    def walk(item, path):
        out.append(_evaluate(item, onto.resolve(item), path, rules, onto))
        for child in item.inner:
            walk(child, path + (item.raw,))

    for top in items:
        walk(top, ())
    return out


def aggregate(assessed: List[Assessed], profile: Profile) -> Verdict:
    """Apply a profile to assessed items. web/lib/verdict.ts mirrors this exactly."""
    rules = set(profile.rules())
    findings = []
    for a in assessed:
        hits = sorted((h for h in a.hits if h.rule in rules),
                      key=lambda h: (-_RANK[h.level], h.rule))
        if hits:
            findings.append(Finding(a.raw, a.path, SEVERITY[hits[0].level], tuple(hits),
                                    a.matches, a.notes))
    findings.sort(key=lambda f: (-_RANK[f.hits[0].level], f.raw, f.path))
    levels = {h.level for f in findings for h in f.hits}
    unassessed = sum(1 for f in findings if any(h.level == GAP for h in f.hits))
    has_items = bool(assessed)
    completeness = Completeness(len(assessed), sum(a.recognised for a in assessed),
                                unassessed, has_items and not unassessed)

    if VIOLATION in levels:
        overall = AVOID
    elif POSSIBLE in levels:
        overall = CAUTION
    elif GAP in levels or not has_items:
        overall = UNVERIFIED
    else:
        overall = SAFE

    caveats = []
    if not has_items:
        caveats.append(NO_INGREDIENTS)
    elif unassessed:
        caveats.append(INCOMPLETE.format(n=unassessed))
    if profile.halal and overall != AVOID:
        caveats.append(NOT_CERTIFIED)
    return Verdict(overall, tuple(findings), completeness, tuple(caveats))


def judge(profile: Profile, items: List[Item], onto: Optional[Ontology] = None) -> Verdict:
    return aggregate(assess(items, profile.rules(), onto), profile)


def judge_text(profile: Profile, raw: str, onto: Optional[Ontology] = None) -> Verdict:
    return judge(profile, parse(raw), onto)


_ONTO = None


def _default_ontology() -> Ontology:
    global _ONTO
    if _ONTO is None:
        _ONTO = Ontology()
    return _ONTO


if __name__ == "__main__":
    import sys
    v = judge_text(Profile(halal=True), sys.argv[1] if len(sys.argv) > 1
                   else "정제수, 설탕, 젤라틴, 주정, 혼합제제")
    print(v.overall, v.completeness, v.caveats)
    for f in v.findings:
        print(f"  {f.severity}  {f.raw}  " + "; ".join(f"{h.rule}: {h.reason} [{h.via}]" for h in f.hits))
