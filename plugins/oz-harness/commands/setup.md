---
description: oz-harness のセットアップ。引数なしでユーザー設定、`project` で今のリポジトリを設定する
argument-hint: "[project]"
disable-model-invocation: true
---

oz-harness のセットアップを行う。引数: `$ARGUMENTS`

どのモードでも、書き込む前に変更点の差分を日本語で示し、AskUserQuestion で確認を取る。既存のキーは消さずにマージする。JSON を書き換える前に `<file>.bak-<YYYYMMDD>` としてバックアップを取る。

## 引数なし: ユーザー設定

1. 設定ディレクトリを `${CLAUDE_CONFIG_DIR:-$HOME/.claude}` から決め、その中の `settings.json` を対象にする。
2. `plugins/known_marketplaces.json` の `oz-harness.installLocation` を読む。statusLine のコマンドは `bash <installLocation>/plugins/oz-harness/statusline/statusline.sh` にする。プラグインのキャッシュは更新のたびに場所が変わるので、`CLAUDE_PLUGIN_ROOT` は使わない。
3. `statusLine` を `{"type":"command","command":<上記>,"padding":0,"refreshInterval":30}` にする。すでに別の statusLine がある場合は、置き換えてよいか確認する。
4. 依存プラグイン（`superpowers`・`i-have-adhd`・`ponytail`・`security-audit`・`modern-web-guidance`・`yomiyasu`・`skillspector`・`deep-research`）の重複を解消する。同じスキルが二重に読み込まれるのを防ぐため。
   - `enabledPlugins` で `<名前>@<oz-harness 以外>` が true なら false にする。
   - 導入済みの `<名前>@oz-harness` の `installPath`（`plugins/installed_plugins.json`）にある `skills/` のフォルダ名を集める。`skills/` が無く直下に `SKILL.md` があるもの（`deep-research`）は、その `name` を使う。プラグイン名とは違うことがある（`skillspector` → `skill-inspector`）。同じ名前の個人スキルが `<設定ディレクトリ>/skills/` にあれば、`<設定ディレクトリ>/skills-backup-<YYYYMMDD>/` へ移す。手を加えたものかもしれないので、移す前に一覧を示して確認し、削除はしない。
5. `echo '{"model":{"display_name":"test"}}' | bash <statusline.sh>` を実行して、statusline が表示されることを確認する。

## `project`: 今のリポジトリ

1. git リポジトリのルートにある `.claude/settings.json` を対象にする。ファイルが無ければ作る。
2. 次の内容をマージする。
   ```json
   {
     "extraKnownMarketplaces": { "oz-harness": { "source": { "source": "github", "repo": "OzawaG/oz-harness" } } },
     "enabledPlugins": { "oz-harness@oz-harness": true }
   }
   ```
3. 最後に、このファイルはコミットしてチームで共有するものだと伝える。メンバーが初回に信頼ダイアログを承認すると、インストールを促される。

最後に、何を変えたかを短く報告し、反映には `/reload-plugins` か新しいセッションが必要だと伝える。
