"""python3 -m unittest discover -s <このディレクトリ> で実行。ネットワークには出ない。"""
import contextlib, http.client, io, json, subprocess, tempfile, unittest
from datetime import date
from pathlib import Path
from unittest import mock

import clef_check
import youtube
from clef_check import label
from youtube import rank, search_url, sub_langs, vtt_to_text, within_days

VTT = """WEBVTT
Kind: captions
Language: ja

00:00:00.240 --> 00:00:01.949 align:start position:0%

こんにちは<00:00:00.640><c>今日は</c>

00:00:01.949 --> 00:00:01.959 align:start position:0%
こんにちは今日は


00:00:01.959 --> 00:00:02.470 align:start position:0%
こんにちは今日は
動画の話です

00:00:35.000 --> 00:00:36.000 align:start position:0%
動画の話です
次の話題
"""


def ans(choice, supports, independent):
    return {"support": {"choice": choice, "probabilities": {"supports": supports}, "confidence": 0.9},
            "independent": {"noul": independent}}


class YouTube(unittest.TestCase):
    def test_vtt_dedupes_rolling_lines_and_groups_by_window(self):
        self.assertEqual(vtt_to_text(VTT), "[0:00] こんにちは今日は 動画の話です\n[0:35] 次の話題")

    def test_within_days(self):
        today = date(2026, 10, 28)
        self.assertTrue(within_days("20260801", 90, today))
        self.assertFalse(within_days("20260701", 90, today))
        self.assertFalse(within_days(None, 90, today))

    def test_search_url_uses_coarsest_upload_filter_that_covers_days(self):
        self.assertTrue(search_url("a b", 7).endswith("search_query=a+b&sp=EgIIAw%3D%3D"))
        self.assertTrue(search_url("a", 30).endswith("&sp=EgIIBA%3D%3D"))
        self.assertTrue(search_url("a", 90).endswith("&sp=EgIIBQ%3D%3D"))
        self.assertNotIn("&sp=", search_url("a", 400))

    def test_rank_by_views_and_drops_live(self):
        es = [{"id": "a", "view_count": 5}, {"id": "b", "view_count": None},
              {"id": "c", "view_count": 9}, {"id": "d", "view_count": 99, "live_status": "is_live"}]
        self.assertEqual([e["id"] for e in rank(es)], ["c", "a", "b"])

    def test_sub_langs_prefers_original_over_translated(self):
        auto = {"ja": [], "en": [], "en-orig": []}
        self.assertEqual(sub_langs({"language": "en", "automatic_captions": auto}), ["en-orig", "en", "ja"])
        self.assertEqual(sub_langs({"subtitles": {"live_chat": [], "ja": []}, "automatic_captions": auto})[0], "ja")
        self.assertEqual(sub_langs({}), [])
        dubbed = {"ar-orig": [], "en-orig": [], "en": [], "ja-orig": []}
        self.assertEqual(sub_langs({"language": "en-US", "automatic_captions": dubbed})[0], "en-orig")

    def test_fetch_reports_download_error_instead_of_no_captions(self):
        info = json.dumps({"upload_date": "20261020", "automatic_captions": {"en-orig": []}})
        done = [subprocess.CompletedProcess([], 0, info, ""), subprocess.CompletedProcess([], 1, "", "ERROR: HTTP Error 429")]
        with tempfile.TemporaryDirectory() as d, mock.patch.object(youtube, "ytdlp", side_effect=done):
            self.assertEqual(youtube.fetch({"id": "x"}, Path(d), 30, date(2026, 10, 28)), (None, "ERROR: HTTP Error 429"))
            self.assertEqual(list(Path(d).iterdir()), [])

    def test_ytdlp_timeout_becomes_a_failed_result(self):
        with mock.patch.object(subprocess, "run", side_effect=subprocess.TimeoutExpired("yt-dlp", 180)):
            self.assertEqual(youtube.ytdlp("x").returncode, 1)


class Clef(unittest.TestCase):
    def test_one_failure_keeps_other_verdicts(self):
        claims = [{"id": i, "claim": "c", "evidence": []} for i in ("a", "b", "c")]
        env = {"CLOUDFLARE_ACCOUNT_ID": "x", "CLOUDFLARE_API_TOKEN": "x"}
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "claims.json"; p.write_text(json.dumps(claims))
            buf = io.StringIO()
            with mock.patch.dict("os.environ", env), mock.patch("sys.argv", ["", str(p)]), contextlib.redirect_stdout(buf), \
                    mock.patch.object(clef_check, "clef", side_effect=[ans("supports", 0.9, 0.8), OSError("HTTP Error 429"), http.client.IncompleteRead(b"")]):
                clef_check.main()
        self.assertEqual([r["label"] for r in json.loads(buf.getvalue())], ["確認済み", "判定失敗", "判定失敗"])

    def test_labels(self):
        self.assertEqual(label(ans("supports", 0.9, 0.8)), "確認済み")
        self.assertEqual(label(ans("supports", 0.9, 0.2)), "一部確認")
        self.assertEqual(label(ans("insufficient", 0.4, 0.9)), "未確認")
        self.assertEqual(label(ans("contradicts", 0.1, 0.9)), "食い違い")


if __name__ == "__main__":
    unittest.main()
