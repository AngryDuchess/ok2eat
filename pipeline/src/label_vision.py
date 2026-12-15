"""Read label photos with a vision model (Gemini) into label text.

    python -m src.label_vision --model gemini-3.8-flash [--ids 2,5] [--long-side 2400]

All shots of one product go in one request. The model only transcribes
(원재료명, the …함유 box, shared-facility / 혼입 sentences, 품목보고번호);
the text is then rebuilt as label text and goes through read_label, so the
rules decide, never the model. Responses are cached in
label_photos/reads/gemini_<model>.json; `--texts` writes the photo → text
map that src.label_bench scores.
"""
import argparse
import base64
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
PHOTOS = ROOT / "label_photos"
TRUTH = PHOTOS / "truth.json"
ENV = Path(__file__).resolve().parents[1] / ".env"
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
MIN_TRY = 20  # seconds: less than this left in the budget isn't worth another request

PROMPT = """These photos show one Korean food package (several shots of the same package when there is more than one).
Transcribe the label text exactly as printed. Do not correct spelling, translate, summarise or add anything that is not printed.
If a word is unreadable, write [?] in its place. Combine the shots: when a list continues across shots, join it once, without repeating overlap.

Return JSON with:
- product_name: the product name as printed, or "" if not visible.
- maker: the manufacturer's company name as printed after 제조원 or 제조사, without the address. If no manufacturer is printed, the 수입원 or 판매원 company instead. "" if none is visible.
- barcode: the digits printed under the barcode, with no spaces, if a barcode is visible. "" if there is no barcode or any of its digits is unreadable; never guess a digit.
- ingredients: the full 원재료명 list as printed, keeping every bracket ( [ { and percentage. If the package has several components with their own lists (e.g. noodles and soup, or two items), give each as "component name: list" separated by " / ".
- allergen_box: the allergen declaration exactly as printed, usually ending in 함유 (e.g. "밀, 대두, 우유 함유" or "알레르기성분: 밀, 대두 함유"). If there are several, join them with " / ". "" if none is printed.
- facility_sentences: every sentence about shared manufacturing facilities or possible mixing (같은 제조시설, 혼입), each verbatim.
- report_numbers: every 품목보고번호 as printed, including hyphens and the factory name in brackets if printed (e.g. "19760342001153(안양)").
- unreadable: short notes on any part of the 원재료명 list, the allergen box or the facility sentences that is cut off, covered by glare or out of frame. Leave it empty when those are fully readable; don't mention other panels (nutrition facts, report number, address, the front).
- list_continues: true when the 원재료명 list runs past the edge of the photos, so part of it isn't in any shot: it is cut off at a side, wraps around a curved bottle or cup, or its end isn't visible. false when the whole list, start to end, is in the photos."""

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "product_name": {"type": "STRING"},
        "maker": {"type": "STRING"},
        "barcode": {"type": "STRING"},
        "ingredients": {"type": "STRING"},
        "allergen_box": {"type": "STRING"},
        "facility_sentences": {"type": "ARRAY", "items": {"type": "STRING"}},
        "report_numbers": {"type": "ARRAY", "items": {"type": "STRING"}},
        "unreadable": {"type": "ARRAY", "items": {"type": "STRING"}},
        "list_continues": {"type": "BOOLEAN"},
    },
    "required": ["product_name", "maker", "barcode", "ingredients", "allergen_box", "facility_sentences", "report_numbers", "unreadable", "list_continues"],
}


class ReadError(Exception):
    """The model couldn't be reached or refused the request (message is safe to log).
    `busy`: overloaded or too slow (503, 429, a timeout), so trying later may work."""

    def __init__(self, message, busy=False):
        super().__init__(message)
        self.busy = busy


def api_key():
    """GEMINI_API_KEY from the environment (a hosted server), else from pipeline/.env."""
    if os.environ.get("GEMINI_API_KEY", "").strip():
        return os.environ["GEMINI_API_KEY"].strip()
    m = re.search(r"^GEMINI_API_KEY=(.*)$", ENV.read_text(encoding="utf-8"), re.M) if ENV.exists() else None
    if not m or not m.group(1).strip():
        raise ReadError(f"GEMINI_API_KEY is not set (environment or {ENV})")
    return m.group(1).strip().strip('"\'')


def jpeg_b64(src, long_side):
    """An image (path or file object) upright, scaled to long_side, as base64 JPEG."""
    im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    im.thumbnail((long_side, long_side))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=90)
    return base64.b64encode(buf.getvalue()).decode()


def read_product(photos, model, key, long_side):
    return read_images([jpeg_b64(PHOTOS / f, long_side) for f in photos], model, key)


def read_images(jpegs, model, key, budget=None):
    """All shots of one package (base64 JPEGs) in one request → transcribed fields.
    budget: seconds for the whole read, retries included (None: the benchmark's
    patient retries). A retry is only tried while at least MIN_TRY seconds are left."""
    parts = [{"inline_data": {"mime_type": "image/jpeg", "data": b}} for b in jpegs]
    return generate(parts + [{"text": PROMPT}], SCHEMA, model, key, budget)


def generate(parts, schema, model, key, budget=None, search=False):
    """One Gemini request → {"fields", "text", "usage", "seconds", "sources"}; ReadError on failure.
    With a schema, `fields` is the JSON answer; without one the answer is prose (`text`).
    search: let the model use Google Search; `sources` lists the pages it grounded on.
    Don't combine the two: with a schema the model skipped searching (2026-10-30)."""
    config = {"temperature": 0}
    if schema:
        config.update(responseMimeType="application/json", responseSchema=schema)
    body = {"contents": [{"role": "user", "parts": parts}], "generationConfig": config}
    if search:
        body["tools"] = [{"google_search": {}}]
    req = urllib.request.Request(URL.format(model=model), data=json.dumps(body).encode(),
                                 headers={"x-goog-api-key": key, "Content-Type": "application/json"})
    end = None if budget is None else time.monotonic() + budget
    for attempt in range(4):
        left = 300 if end is None else min(300, end - time.monotonic())
        try:
            t = time.time()
            d = json.load(urllib.request.urlopen(req, timeout=left))
            break
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")[:300]
            busy = e.code in (429, 500, 503)
            wait = 20 * (attempt + 1) if end is None else 3
            if busy and attempt < 3 and (end is None or end - time.monotonic() > wait + MIN_TRY):
                print(f"  {e.code}, retrying: {msg[:120]}", flush=True)
                time.sleep(wait)
                continue
            raise ReadError(f"HTTP {e.code}: {msg}", busy=busy)
        except (urllib.error.URLError, TimeoutError) as e:
            reason = getattr(e, "reason", e)
            raise ReadError(f"model not reachable: {reason}", busy=isinstance(reason, TimeoutError))
    try:
        cand = d["candidates"][0]
        text = "".join(p.get("text", "") for p in cand["content"]["parts"] if not p.get("thought"))
        fields = json.loads(text) if schema else None
    except (KeyError, IndexError, ValueError):
        raise ReadError(f"no usable answer: {json.dumps(d.get('promptFeedback') or d)[:200]}")
    chunks = cand.get("groundingMetadata", {}).get("groundingChunks", [])
    sources = [{"title": c["web"].get("title", ""), "uri": c["web"].get("uri", "")} for c in chunks if "web" in c]
    return {"fields": fields, "text": text, "usage": d.get("usageMetadata", {}), "seconds": round(time.time() - t, 1),
            "sources": sources}


def as_label_text(f):
    """The fields as label text, in the order read_label expects."""
    lines = [f"원재료명: {f['ingredients']}"]
    for box in filter(None, (b.strip() for b in f["allergen_box"].split(" / "))):
        lines.append(box if box.endswith(".") else box + ".")
    lines += [s if s.rstrip().endswith(".") else s + "." for s in f["facility_sentences"]]
    if f["report_numbers"]:
        lines.append("품목보고번호: " + " ".join(f["report_numbers"]))
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="gemini-3.8-flash")
    ap.add_argument("--ids", help="comma-separated product ids (default: all)")
    ap.add_argument("--long-side", type=int, default=2400)
    ap.add_argument("--texts", help="write the photo → text map for src.label_bench here")
    a = ap.parse_args(argv)
    truth = json.loads(TRUTH.read_text(encoding="utf-8"))
    ids = {int(i) for i in a.ids.split(",")} if a.ids else None
    cache_path = PHOTOS / "reads" / f"gemini_{a.model}.json"
    cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {}
    key = None
    for p in truth["products"]:
        if ids and p["id"] not in ids or str(p["id"]) in cache:
            continue
        key = key or api_key()
        r = read_product(p["photos"], a.model, key, a.long_side)
        cache[str(p["id"])] = {"photos": p["photos"], "long_side": a.long_side, **r}
        cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
        u = r["usage"]
        print(f"{p['id']:>2} {r['seconds']:>5}s in {u.get('promptTokenCount')} out {u.get('candidatesTokenCount')} "
              f"think {u.get('thoughtsTokenCount', 0)}", flush=True)
    if a.texts:
        texts = {}
        for p in truth["products"]:
            if str(p["id"]) in cache:
                texts[p["photos"][0]] = as_label_text(cache[str(p["id"])]["fields"])
        Path(a.texts).write_text(json.dumps(texts, ensure_ascii=False, indent=1), encoding="utf-8")
    tot = [sum(c["usage"].get(k, 0) for c in cache.values())
           for k in ("promptTokenCount", "candidatesTokenCount", "thoughtsTokenCount")]
    print(f"cached {len(cache)} products; tokens in {tot[0]}, out {tot[1]}, thinking {tot[2]}")


if __name__ == "__main__":
    try:
        main()
    except ReadError as e:
        sys.exit(str(e))
