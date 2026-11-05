import json, os, sys, time
from rapidocr import RapidOCR, LangRec, OCRVersion, ModelType
ver = sys.argv[1] if len(sys.argv) > 1 else "PPOCRV5"
eng = RapidOCR(params={"Rec.lang_type": LangRec.KOREAN, "Rec.ocr_version": getattr(OCRVersion, ver), "Rec.model_type": ModelType.MOBILE,
                       "Det.limit_side_len": 2400, "Det.limit_type": "max"})
out, ms = {}, []
for f in sorted(os.listdir("ocr/in")):
    t = time.time()
    r = eng(os.path.join("ocr/in", f))
    ms.append(time.time() - t)
    out[f[:-4] + ".jpg"] = "\n".join(r.txts or [])
    print(f, len(r.txts or []), f"{ms[-1]:.1f}s", flush=True)
json.dump(out, open(f"ocr/rapid_{ver}.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("mean s/photo", sum(ms) / len(ms))
