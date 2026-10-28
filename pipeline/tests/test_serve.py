import base64
import io
import unittest
from unittest import mock

from PIL import Image

from src import serve
from src.label_vision import as_label_text

# Gemini's fields for 치토스 (label_photos product 16), as the benchmark read them.
FIELDS = {
    "product_name": "치토스 스모키바베큐맛",
    "ingredients": "옥수수그릿츠(옥수수(호주산)), 식물성유지(팜올레인유(말레이시아산)), 쌀, 활성밀글루텐",
    "allergen_box": "대두, 달걀, 닭고기, 밀 함유",
    "facility_sentences": ["우유, 땅콩, 새우, 돼지고기, 토마토 혼입 가능"],
    "report_numbers": ["19830308010216"],
    "unreadable": [],
}


def jpeg(color="white") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), color).save(buf, "JPEG")
    return buf.getvalue()


class DecodeImagesTest(unittest.TestCase):
    def test_accepts_base64_and_data_urls(self):
        b = jpeg()
        s = base64.b64encode(b).decode()
        self.assertEqual(serve.decode_images({"images": [s, "data:image/jpeg;base64," + s]}), [b, b])

    def test_rejects_bad_bodies(self):
        for body in [{}, {"images": []}, {"images": "x"}, {"images": [1]}, ["x"],
                     {"images": ["not base64!"]}, {"images": ["QQ=="] * (serve.MAX_IMAGES + 1)}]:
            self.assertIsInstance(serve.decode_images(body), str, body)


class ReadPhotosTest(unittest.TestCase):
    def setUp(self):
        serve.READS.clear()
        patches = [mock.patch.object(serve, "api_key", return_value="k"),
                   mock.patch.object(serve, "read_images",
                                     return_value={"fields": FIELDS, "usage": {}, "seconds": 9.0})]
        self.read_images = patches[1].start()
        patches[0].start()
        for p in patches:
            self.addCleanup(p.stop)

    def test_same_photos_are_read_once(self):
        a = serve.read_photos([jpeg()], "m")
        b = serve.read_photos([jpeg()], "m")
        self.assertEqual(self.read_images.call_count, 1)
        self.assertEqual((a["cached"], b["cached"]), (False, True))
        self.assertEqual(b["fields"], FIELDS)

    def test_other_photos_or_model_are_read_again(self):
        serve.read_photos([jpeg()], "m")
        serve.read_photos([jpeg("black")], "m")
        serve.read_photos([jpeg()], "other")
        self.assertEqual(self.read_images.call_count, 3)

    def test_photos_are_scaled_before_sending(self):
        big = io.BytesIO()
        Image.new("RGB", (4032, 3024)).save(big, "JPEG")
        serve.read_photos([big.getvalue()], "m")
        sent = base64.b64decode(self.read_images.call_args.args[0][0])
        self.assertEqual(max(Image.open(io.BytesIO(sent)).size), serve.LONG_SIDE)

    def test_not_an_image_raises_oserror(self):
        with self.assertRaises(OSError):
            serve.read_photos([b"plain text"], "m")

    def test_read_text_is_assessed_like_pasted_text(self):
        text = as_label_text(FIELDS)
        out = serve.assess_text(text)
        self.assertEqual(out["label"]["declared"], ["대두", "달걀", "닭고기", "밀"])
        self.assertEqual(out["label"]["reportNumbers"], ["19830308010216"])
        self.assertEqual(len(out["label"]["crossContact"]), 1)


if __name__ == "__main__":
    unittest.main()
