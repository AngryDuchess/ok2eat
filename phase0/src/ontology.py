"""Ingredient ontology v1: load ontology/ingredients_v1.csv and resolve parser keys.

Each row is one canonical ingredient with dietary attributes. Values are
deliberately not booleans: 'possible', 'uncertain', 'source_dependent' and
'doubtful' carry the cases public data cannot settle. `halal` only expresses
risk — its best value is 'none_known', never 'halal'.
"""
import csv
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

from src.parser import Item, normalize_key

CSV_PATH = Path(__file__).parent.parent / "ontology" / "ingredients_v1.csv"

VOCAB = {
    "kind": {"ingredient", "additive", "compound", "flavor"},
    "animal": {"no", "dairy", "egg", "meat", "fish", "shellfish", "insect", "bee",
               "source_dependent", "unknown"},
    "pork": {"no", "yes", "possible"},
    "alcohol": {"no", "yes", "possible"},
    "vegetarian": {"yes", "likely", "uncertain", "no"},
    "vegan": {"yes", "likely", "uncertain", "no"},
    "halal": {"none_known", "doubtful", "prohibited"},
    "confidence": {"high", "medium", "low"},
}
# Korean mandatory allergen labelling groups plus international extras
ALLERGENS = {
    "egg", "milk", "buckwheat", "peanut", "soy", "wheat", "mackerel", "crab", "shrimp",
    "pork", "peach", "tomato", "sulfite", "walnut", "chicken", "beef", "squid",
    "shellfish", "pine_nut",                     # 식품 등의 표시기준 알레르기 유발물질
    "sesame", "tree_nut",                        # not mandatory in Korea
}


@dataclass(frozen=True)
class Entry:
    key: str
    aliases: tuple
    en: str
    kind: str
    allergens: tuple
    animal: str
    pork: str
    alcohol: str
    vegetarian: str
    vegan: str
    halal: str
    confidence: str
    note: str


class Ontology:
    def __init__(self, path: Path = CSV_PATH):
        self.entries: List[Entry] = []
        self.index: Dict[str, Entry] = {}
        with open(path, encoding="utf-8", newline="") as f:
            for line_no, row in enumerate(csv.DictReader(f), start=2):
                self._add(row, line_no)

    def _add(self, row, line_no):
        for col, allowed in VOCAB.items():
            if row[col] not in allowed:
                raise ValueError(f"line {line_no}: {col}={row[col]!r} not in {sorted(allowed)}")
        allergens = tuple(a for a in row["allergens"].split("|") if a)
        bad = set(allergens) - ALLERGENS
        if bad:
            raise ValueError(f"line {line_no}: unknown allergen(s) {sorted(bad)}")
        e = Entry(
            key=normalize_key(row["key"]),
            aliases=tuple(normalize_key(a) for a in row["aliases"].split("|") if a),
            en=row["en"], kind=row["kind"], allergens=allergens,
            animal=row["animal"], pork=row["pork"], alcohol=row["alcohol"],
            vegetarian=row["vegetarian"], vegan=row["vegan"], halal=row["halal"],
            confidence=row["confidence"], note=row["note"],
        )
        for k in (e.key,) + e.aliases:
            if k in self.index and self.index[k] is not e:
                raise ValueError(f"line {line_no}: key {k!r} already maps to {self.index[k].key!r}")
            self.index[k] = e
        self.entries.append(e)

    def lookup(self, key: str) -> Optional[Entry]:
        return self.index.get(normalize_key(key))

    def resolve(self, item: Item) -> List[Entry]:
        """Entries for one parsed item: its own key, else each 'A 또는 B' alternative.

        Notes are also checked (e.g. 합성착향료(Ethanol)) because they can name
        a substance that matters, such as ethanol as a flavour carrier.
        """
        found = []
        e = self.lookup(item.key)
        if e:
            found.append(e)
        else:
            found += [x for x in (self.lookup(a) for a in item.alternatives) if x]
        found += [x for x in (self.lookup(n) for n in item.notes) if x and x not in found]
        return found


if __name__ == "__main__":
    o = Ontology()
    print(f"{len(o.entries)} entries, {len(o.index)} keys/aliases")
