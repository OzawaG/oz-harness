# oz-harness

各リポジトリから共通で呼び出す Claude Code のハーネス。マーケットプレイス1つと本体プラグイン1つで構成する。

| 中身 | 実体 |
| --- | --- |
| commit の前に `/code-review`、push の前に `/security-review` を必須にする | `plugins/oz-harness/hooks/register.tsx`（Mod の `tool.call` ゲート） |
| コンテキスト内訳の帯をプロンプトの上に表示する | 同じファイルの `ui.render AbovePrompt`。ターンが終わるたびに更新する |
| 回答を日本語にし、質問は AskUserQuestion で出させる | `prompt.compose` で毎ターン指示を注入。文中の質問で終わったターンは `classic.Stop` で1回差し戻す |
| superpowers / i-have-adhd / ponytail / security-audit / modern-web-guidance / yomiyasu / skillspector / deep-research | `.claude-plugin/marketplace.json` で sha を固定し、`dependencies` で自動インストールする |
| statusline（model·effort │ dir branch │ ctx │ 5h │ 7d） | `plugins/oz-harness/statusline/statusline.sh` |
| `cross-research` スキル: Google・X（Grok）・Instagram（Muse）・YouTube を横断して調べ、Clef で裏取りする | `plugins/oz-harness/skills/cross-research/`、外部の文章を読む役は `plugins/oz-harness/agents/`（コマンド実行もファイル書き込みもできない） |
| `ai-official` スキル: AI 各社の公式サイト・ドキュメント・公式 SNS だけから、新着や仕様を調べる | `plugins/oz-harness/skills/ai-official/`、情報源の一覧は同じ場所の `sources.md`（会社を足すときはここに追記する） |

## インストール（ユーザー単位）

```
/plugin marketplace add OzawaG/oz-harness        # ローカルのパスでも可
/plugin install oz-harness@oz-harness            # 依存する8つも一緒に入る
```

続けて `/oz-harness:setup` を実行すると、statusLine の設定と、依存プラグインと重複するプラグイン・個人スキルの解消が行われる。statusLine はプラグインに同梱できない仕様のため、このコマンドでユーザー設定に書き込む。

0.3.0 以前から更新して `failed to load` になったときは、増えた依存を `claude plugin install <名前>@oz-harness` で入れる（`modern-web-guidance`・`yomiyasu`・`skillspector`・`deep-research`）。

## リポジトリへの導入

対象のリポジトリで `/oz-harness:setup project` を実行する。`.claude/settings.json` にマーケットプレイスとプラグインの設定がマージされる。中身は `templates/project-settings.json` と同じ。

## レビューゲート

- Bash から `git commit` を実行すると、その前に Skill の `code-review` が成功しているか確認し、まだなら deny する。`git push` の場合は `security-review` を確認する。人がプロンプトに `/code-review` や `/security-review` と打った場合も、実行済みとして扱う。
- commit または push が成功すると、実行済みの記録はリセットされる。
- 無効にするには、プラグイン設定の `reviewGate` を false にする。

## 開発

```
claude plugin validate plugins/oz-harness
claude plugin test plugins/oz-harness
```

上流プラグインを更新するときは、`git ls-remote https://github.com/<repo> HEAD` で sha を確認し、marketplace.json の sha を書き換える。
