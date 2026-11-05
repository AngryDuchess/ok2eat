"""Read label photos with PaddleOCR-VL (local, Apple Silicon) into label text.

Runs in its own venv (Python 3.12; paddlepaddle, paddleocr[doc-parser],
mlx-vlm), not the pipeline's. Start the VLM server first:

    mlx_vlm.server --port 8111
    python pipeline/src/label_paddlevl.py [--ids 2,5] [--server-pid PID]

Every shot of a product goes through the PaddleOCR-VL pipeline (layout
detection on CPU, block recognition by the VLM server); the shots' text is
joined into one string per product, which goes straight into read_label.
Raw blocks are cached in label_photos/reads/paddleocr_vl.json; the photo →
text map for src.label_bench is written to paddleocr_vl_texts.json.
"""
import argparse
import html
import json
import re
import resource
import subprocess
import tempfile
import time
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
PHOTOS = ROOT / "label_photos"
TRUTH = PHOTOS / "truth.json"
CACHE = PHOTOS / "reads" / "paddleocr_vl.json"
TEXTS = PHOTOS / "reads" / "paddleocr_vl_texts.json"
MODEL = "PaddlePaddle/PaddleOCR-VL-1.6"


def block_text(b):
    """One layout block as plain text: images dropped, table cells joined."""
    if b["label"] in ("image", "chart", "seal"):
        return ""
    t = b["content"]
    t = re.sub(r"</td>|</th>", " ", t)
    t = re.sub(r"</tr>", "\n", t)
    t = re.sub(r"<[^>]+>", "", t)
    return html.unescape(t).strip()


def footprint_peak(pid):
    """Lifetime peak physical footprint of a process, unified (GPU) memory included."""
    out = subprocess.run(["footprint", str(pid)], capture_output=True, text=True).stdout
    m = re.search(r"phys_footprint_peak: ([\d.]+) (KB|MB|GB)", out)
    return float(m.group(1)) / {"KB": 2**20, "MB": 2**10, "GB": 1}[m.group(2)] if m else None


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", help="comma-separated product ids (default: all)")
    ap.add_argument("--server", default="http://localhost:8111/")
    ap.add_argument("--server-pid", type=int, help="report this process's peak memory (the mlx_vlm.server Python)")
    a = ap.parse_args(argv)

    from paddleocr import PaddleOCRVL
    pipe = PaddleOCRVL(vl_rec_backend="mlx-vlm-server", vl_rec_server_url=a.server, vl_rec_api_model_name=MODEL)

    truth = json.loads(TRUTH.read_text(encoding="utf-8"))
    ids = {int(i) for i in a.ids.split(",")} if a.ids else None
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    tmp = Path(tempfile.mkdtemp())
    for p in truth["products"]:
        if ids and p["id"] not in ids or str(p["id"]) in cache:
            continue
        t0, shots = time.time(), []
        for f in p["photos"]:
            up = tmp / f
            ImageOps.exif_transpose(Image.open(PHOTOS / f)).convert("RGB").save(up, quality=92)
            t = time.time()
            res = next(iter(pipe.predict(str(up))))
            blocks = [{"label": b["block_label"], "content": b["block_content"]}
                      for b in res.json["res"]["parsing_res_list"]]
            shots.append({"photo": f, "seconds": round(time.time() - t, 1), "blocks": blocks})
        cache[str(p["id"])] = {"photos": p["photos"], "seconds": round(time.time() - t0, 1), "shots": shots}
        CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{p['id']:>2} {cache[str(p['id'])]['seconds']:>6}s  {len(p['photos'])} shot(s)", flush=True)

    texts = {}
    for p in truth["products"]:
        c = cache.get(str(p["id"]))
        if c:
            texts[p["photos"][0]] = "\n".join(filter(None, (block_text(b) for s in c["shots"] for b in s["blocks"])))
    TEXTS.write_text(json.dumps(texts, ensure_ascii=False, indent=1), encoding="utf-8")

    secs = [c["seconds"] for c in cache.values()]
    print(f"cached {len(cache)} products; mean {sum(secs) / len(secs):.1f}s, max {max(secs)}s per product")
    print(f"client peak RSS {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**30:.2f} GB"
          + (f", server peak footprint {footprint_peak(a.server_pid):.2f} GB" if a.server_pid else ""))


if __name__ == "__main__":
    main()
