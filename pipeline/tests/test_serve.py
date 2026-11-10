import base64
import io
import json
import unittest
import urllib.error
from unittest import mock

from PIL import Image

from src import label_vision, serve
from src.label_vision import ReadError, as_label_text

# Gemini's fields for 치토스 (label_photos product 16), as the benchmark read them.
FIELDS = {
    "product_name": "치토스 스모키바베큐맛",
    "maker": "롯데웰푸드(주)",
    "barcode": "8801062318179",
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

    def test_reads_have_a_time_budget(self):
        serve.read_photos([jpeg()], "m")
        self.assertEqual(self.read_images.call_args.kwargs["budget"], serve.READ_BUDGET)

    def test_not_an_image_raises_oserror(self):
        with self.assertRaises(OSError):
            serve.read_photos([b"plain text"], "m")

    def test_read_text_is_assessed_like_pasted_text(self):
        text = as_label_text(FIELDS)
        out = serve.assess_text(text)
        self.assertEqual(out["label"]["declared"], ["대두", "달걀", "닭고기", "밀"])
        self.assertEqual(out["label"]["reportNumbers"], ["19830308010216"])
        self.assertEqual(len(out["label"]["crossContact"]), 1)


def gemini_answer(fields=FIELDS) -> io.BytesIO:
    body = {"candidates": [{"content": {"parts": [{"text": json.dumps(fields, ensure_ascii=False)}]}}]}
    return io.BytesIO(json.dumps(body).encode())


def http_error(code) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("u", code, "x", {}, io.BytesIO(b'{"error": "high demand"}'))


class ReadImagesTest(unittest.TestCase):
    """Gemini failures (2026-10-28: 503 "high demand", then a request that never answered)."""

    def setUp(self):
        self.urlopen = mock.patch.object(label_vision.urllib.request, "urlopen").start()
        self.sleep = mock.patch.object(label_vision.time, "sleep").start()
        self.addCleanup(mock.patch.stopall)

    def read(self, budget=120):
        return label_vision.read_images(["QQ=="], "m", "k", budget=budget)

    def test_overloaded_then_answers(self):
        self.urlopen.side_effect = [http_error(503), gemini_answer()]
        self.assertEqual(self.read()["fields"], FIELDS)
        self.assertLessEqual(sum(c.args[0] for c in self.sleep.call_args_list), 5)

    def test_still_overloaded_is_busy(self):
        self.urlopen.side_effect = http_error(503)
        with self.assertRaises(ReadError) as e:
            self.read()
        self.assertTrue(e.exception.busy)

    def test_no_retry_without_time_left(self):
        self.urlopen.side_effect = http_error(503)
        with self.assertRaises(ReadError):
            self.read(budget=label_vision.MIN_TRY)
        self.assertEqual(self.urlopen.call_count, 1)

    def test_each_request_waits_within_the_budget(self):
        self.urlopen.return_value = gemini_answer()
        self.read(budget=120)
        self.assertLessEqual(self.urlopen.call_args.kwargs["timeout"], 120)

    def test_no_answer_in_time_is_busy(self):
        self.urlopen.side_effect = TimeoutError("The read operation timed out")
        with self.assertRaises(ReadError) as e:
            self.read()
        self.assertTrue(e.exception.busy)

    def test_refused_is_not_busy(self):
        self.urlopen.side_effect = http_error(400)
        with self.assertRaises(ReadError) as e:
            self.read()
        self.assertFalse(e.exception.busy)
        self.assertEqual(self.urlopen.call_count, 1)

    def test_offline_is_not_busy(self):
        self.urlopen.side_effect = urllib.error.URLError(OSError("getaddrinfo failed"))
        with self.assertRaises(ReadError) as e:
            self.read()
        self.assertFalse(e.exception.busy)


if __name__ == "__main__":
    unittest.main()
