"""主張ごとの裏取り判定を Cloudflare の Clef (判定専用モデル) に任せる。

入力: claims.json = [{"id": "c1", "claim": "...", "evidence": [{"source": "Google", "text": "...", "url": "..."}]}]
出力: 標準出力に [{"id", "label", "support", "confidence", "independent"}]。失敗した主張は {"id", "label": "判定失敗", "error"}
認証: 環境変数 CLOUDFLARE_ACCOUNT_ID と CLOUDFLARE_API_TOKEN (Workers AI の権限) だけを読む。
"""
import http.client, json, os, sys, urllib.request

QUESTIONS = {
    "support": {
        "type": "choice",
        "instructions": "根拠 (evidence) は、主張 (claim) を裏付けているか？",
        "criteria": {
            "supports": "根拠の内容が主張とはっきり一致する",
            "contradicts": "根拠の内容が主張と食い違う",
            "insufficient": "根拠が無関係、または判断できるだけの情報が無い",
        },
    },
    "independent": {
        "type": "noul",
        "instructions": "主張を裏付ける根拠のうち、互いに独立した (同じ記事の引き写しではない) 情報源が2つ以上あるか？",
    },
}


def label(ans):
    """Clef の答えを報告書の印に変える。"""
    s, ind = ans["support"], ans["independent"]["noul"]
    if s["choice"] == "contradicts":
        return "食い違い"
    p = s["probabilities"].get("supports", 0)
    if p >= 0.7 and ind >= 0.5:
        return "確認済み"
    if p >= 0.5:
        return "一部確認"
    return "未確認"


def clef(state):
    acc, tok = os.environ.get("CLOUDFLARE_ACCOUNT_ID"), os.environ.get("CLOUDFLARE_API_TOKEN")
    req = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/accounts/{acc}/ai/run/@cf/cloudflare/clef",
        data=json.dumps({"model": "clef", "state": state, "questions": QUESTIONS}, ensure_ascii=False).encode(),
        headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=60))["result"]["answers"]


def main():
    if not (os.environ.get("CLOUDFLARE_ACCOUNT_ID") and os.environ.get("CLOUDFLARE_API_TOKEN")):
        print(json.dumps({"error": "CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN が未設定"}, ensure_ascii=False)); sys.exit(2)
    out = []
    for c in json.load(open(sys.argv[1], encoding="utf-8")):
        try:
            a = clef({"claim": c["claim"], "evidence": c["evidence"]})
            out.append({"id": c["id"], "label": label(a), "support": a["support"]["choice"],
                        "confidence": round(a["support"]["confidence"], 2), "independent": round(a["independent"]["noul"], 2)})
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as e:  # 1件の失敗で、済んだ判定まで失わない
            out.append({"id": c["id"], "label": "判定失敗", "error": f"{type(e).__name__}: {e}"[:200]})
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
