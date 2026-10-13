# oz-harness

各リポジトリから共通で呼び出す Claude Code のハーネス。マーケットプレイス1つと本体プラグイン1つで構成する。

| 中身 | 実体 |
| --- | --- |
| commit の前に `/code-review`、push の前に `/security-review` を必須にする | `plugins/oz-harness/hooks/register.tsx`（Mod の `tool.call` ゲート） |
| コンテキスト内訳の帯をプロンプトの上に表示する | 同じファイルの `ui.render AbovePrompt`。ターンが終わるたびに更新する |
| 回答を日本語にし、質問は AskUserQuestion で出させる | `prompt.compose` で毎ターン指示を注入。文中の質問で終わったターンは `classic.Stop` で1回差し戻す |
| superpowers / i-have-adhd / ponytail / security-audit | `.claude-plugin/marketplace.json` で sha を固定し、`dependencies` で自動インストールする |
| statusline（model·effort │ dir branch │ ctx │ 5h │ 7d） | `plugins/oz-harness/statusline/statusline.sh` |

## インストール（ユーザー単位）

```
/plugin marketplace add OzawaG/oz-harness        # ローカルのパスでも可
/plugin install oz-harness@oz-harness            # 依存する4つも一緒に入る
```

statusLine はプラグインに同梱できない（公式の仕様）。ユーザー設定に次を書く。

```json
"statusLine": { "type": "command", "command": "bash ~/.claude/plugins/marketplaces/oz-harness/plugins/oz-harness/statusline/statusline.sh", "padding": 0, "refreshInterval": 30 }
```

`CLAUDE_CONFIG_DIR` を使っている場合は、`~/.claude` の部分をそのディレクトリに読み替える。

## リポジトリへの導入

`templates/project-settings.json` の中身を、そのリポジトリの `.claude/settings.json` にマージする。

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
