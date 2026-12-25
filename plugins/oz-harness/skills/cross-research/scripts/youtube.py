"""YouTube をキーワード検索し、上位動画の字幕をファイルに書き出す。

標準出力の JSON にはタイトル等の外部テキストを入れない (呼び出し側はコマンドを実行できるため)。
字幕ファイルは読み取り専用の source-reader エージェントに読ませる。
"""
import argparse, json, re, subprocess, sys
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import quote_plus

TAG = re.compile(r"<[^>]+>")
CUE = re.compile(r"^(\d+):(\d\d):(\d\d)\.\d+ -->")


def vtt_to_text(vtt, window=30):
    """自動字幕の VTT を「[m:ss] 本文」の行にまとめる。自動字幕は同じ行が次のキューに繰り返されるので重複を除く。"""
    out, recent, start, buf, t = [], [], None, [], 0
    for line in vtt.splitlines():
        m = CUE.match(line)
        if m:
            h, mi, s = map(int, m.groups()); t = h * 3600 + mi * 60 + s
            continue
        text = TAG.sub("", line).strip()
        if not text or text.startswith(("WEBVTT", "Kind:", "Language:")) or text in recent:
            continue
        recent = (recent + [text])[-2:]
        if start is None:
            start = t
        elif t - start >= window:
            out.append(f"[{start // 60}:{start % 60:02d}] " + " ".join(buf)); start, buf = t, []
        buf.append(text)
    if buf:
        out.append(f"[{start // 60}:{start % 60:02d}] " + " ".join(buf))
    return "\n".join(out)


def within_days(upload_date, days, today):
    return bool(upload_date) and datetime.strptime(upload_date, "%Y%m%d").date() >= today - timedelta(days=days)


def search_url(query, days):
    """YouTube 検索の「アップロード日」絞り込み (今週/今月/今年) を付けた URL。細かい日数は within_days で見る。"""
    sp = next((code for limit, code in ((7, "EgIIAw%3D%3D"), (31, "EgIIBA%3D%3D"), (365, "EgIIBQ%3D%3D")) if days <= limit), None)
    return f"https://www.youtube.com/results?search_query={quote_plus(query)}" + (f"&sp={sp}" if sp else "")


def rank(entries):
    """検索結果を再生数の多い順に。配信中・予定の枠は字幕が無いので除く。"""
    ok = [e for e in entries if e.get("id") and e.get("live_status") not in ("is_live", "is_upcoming")]
    return sorted(ok, key=lambda e: e.get("view_count") or 0, reverse=True)


def sub_langs(info):
    """試す字幕の言語を良い順に。翻訳された自動字幕は 429 になりやすく機械翻訳でもあるので最後にする。"""
    manual = [l for l in info.get("subtitles") or {} if l != "live_chat"]
    auto = info.get("automatic_captions") or {}
    lang = info.get("language") or ""
    own = [lang, lang.split("-")[0]]  # 音声は en-US でも字幕は en のことがある
    order = [l for l in own + ["ja", "en"] if l in manual]
    order += [f"{l}-orig" for l in own if f"{l}-orig" in auto]  # 自動吹き替えの言語にも -orig が付くので、元の言語を先に
    order += [l for l in auto if l.endswith("-orig")] + manual + [l for l in own + ["ja", "en"] if l in auto]
    return list(dict.fromkeys(order))[:3]


def ytdlp(*args):
    cmd = ["yt-dlp", "--ignore-config", "--no-warnings", *args]  # 作業ディレクトリの yt-dlp.conf は --exec を含みうる
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    except subprocess.TimeoutExpired:  # 1本の遅れで全体を止めない
        return subprocess.CompletedProcess(cmd, 1, "", "yt-dlp が180秒で時間切れ")


def last_error(r):
    return (r.stderr.strip().splitlines() or ["取得失敗"])[-1][:200]


def fetch(entry, out, days, today):
    """1本分の情報と字幕を取る。使えない理由があれば (None, 理由) を返す。"""
    url = f"https://www.youtube.com/watch?v={entry['id']}"
    r = ytdlp("-j", url)
    if not r.stdout.strip():
        return None, last_error(r)
    raw = r.stdout.splitlines()[0]
    info = json.loads(raw)
    if not within_days(info.get("upload_date"), days, today):
        return None, f"{days}日より前の動画"
    subs, why = [], "字幕なし"
    saved = out / f"{entry['id']}.info.json"
    saved.write_text(raw, encoding="utf-8")
    for lang in sub_langs(info):
        r = ytdlp("--load-info-json", str(saved), "--skip-download", "--write-subs", "--write-auto-subs",
                  "--sub-langs", lang, "--sub-format", "vtt", "-o", str(out / "%(id)s.%(ext)s"))
        subs = sorted(out.glob(f"{entry['id']}.*.vtt"))
        if subs:
            break
        if r.returncode != 0:
            why = last_error(r)
    saved.unlink()
    if not subs:
        return None, why
    text = vtt_to_text(subs[0].read_text(encoding="utf-8"))
    for s in subs:
        s.unlink()
    path = out / f"{entry['id']}.md"
    path.write_text(
        f"channel: {info.get('channel')}\ntitle: {info.get('title')}\n\n## Description\n\n{info.get('description') or ''}\n\n"
        f"## Transcript\n\n{text}\n", encoding="utf-8")
    published = datetime.strptime(info["upload_date"], "%Y%m%d").date().isoformat()
    return {"id": entry["id"], "url": url, "views": info.get("view_count"), "published": published, "path": str(path)}, None


def main():
    p = argparse.ArgumentParser(prog="youtube")
    p.add_argument("query")
    p.add_argument("--out", required=True)
    p.add_argument("--max", type=int, default=5)
    p.add_argument("--days", type=int, default=30)
    p.add_argument("--pool", type=int, default=15, help="検索で見る候補の数")
    a = p.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    r = ytdlp("--flat-playlist", "-j", "--playlist-end", str(a.pool), search_url(a.query, a.days))
    if r.returncode != 0:
        print(json.dumps({"error": r.stderr.strip()[-300:]}, ensure_ascii=False)); sys.exit(1)
    entries = [json.loads(l) for l in r.stdout.splitlines() if l.strip()]
    result = {"videos": [], "skipped": []}
    for e in rank(entries):
        if len(result["videos"]) >= a.max:
            break
        v, why = fetch(e, out, a.days, date.today())
        if v:
            result["videos"].append(v)
        else:
            result["skipped"].append({"url": f"https://www.youtube.com/watch?v={e['id']}", "reason": why})
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
