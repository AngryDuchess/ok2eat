"""A second look at a saved label read, for the reviewer (M5, 2026-11-10).

The web app keeps every read of a product we don't have (web/lib/server/scans.ts) and
sends it here right after saving: the same photos and what was read from them go back
to the model, which compares the two word by word. The answer is shown on /review
(which words to check, and whether to approve) and lets two agreeing reads of one
barcode go live without the reviewer. It never changes the read or the verdict.
"""
from src.label_vision import generate

PROMPT = """These photos show one Korean food package. Below is what was transcribed from them earlier. Check the transcription against the photos, word by word.

Transcription:
- product name: {product_name}
- maker: {maker}
- barcode: {barcode}
- ingredients (원재료명): {ingredients}
- allergen box: {allergen_box}

Return JSON with:
- same_package: false if the photos show more than one different product, or no food label at all.
- flags: every place where the transcription differs from what is printed, or where the print is too unclear to be sure. For each: field (product_name, maker, barcode, ingredients or allergen_box), read (the words as transcribed, "" if they were left out), printed (what the photo shows, "" if it can't be made out), and problem (one short sentence). Don't flag spacing, punctuation, or the order in which several shots were joined. A word missing from the ingredients or the allergen box is a flag.
- recommendation: "approve" when name, maker, ingredients and allergen box match the photos (flags empty, or only about the barcode or name spacing); "fix" when there are words to correct; "reject" when same_package is false or the photos can't be used.
- reason: one short sentence for the reviewer."""

FIELDS = ("product_name", "maker", "barcode", "ingredients", "allergen_box")

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "same_package": {"type": "BOOLEAN"},
        "flags": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "field": {"type": "STRING", "enum": list(FIELDS)},
            "read": {"type": "STRING"}, "printed": {"type": "STRING"}, "problem": {"type": "STRING"},
        }, "required": ["field", "read", "printed", "problem"]}},
        "recommendation": {"type": "STRING", "enum": ["approve", "fix", "reject"]},
        "reason": {"type": "STRING"},
    },
    "required": ["same_package", "flags", "recommendation", "reason"],
}


def check_read(jpegs, fields: dict, model: str, key: str, budget: float) -> dict:
    """base64 JPEGs and the read's fields → {"same_package", "flags", "recommendation", "reason", "seconds"}."""
    text = PROMPT
    for f in FIELDS:
        text = text.replace("{" + f + "}", str(fields.get(f) or "") or "(none)")
    parts = [{"inline_data": {"mime_type": "image/jpeg", "data": b}} for b in jpegs]
    r = generate(parts + [{"text": text}], SCHEMA, model, key, budget)
    return {**r["fields"], "seconds": r["seconds"]}
