#!/usr/bin/env bash
# Claude Code status line (user scope)
#
# 表示: モデル · エフォート | ディレクトリ ブランチ | コンテキスト使用率 | 5時間/7日の利用枠
#
# 入力は stdin の JSON (Claude Code 2.1.x)。主なフィールド:
#   .model.display_name           モデル表示名
#   .effort.level                 low|medium|high|xhigh (対応モデルのみ)
#   .fast_mode                    fast mode の on/off
#   .workspace.current_dir        カレントディレクトリ
#   .worktree.branch              worktree 使用時のブランチ
#   .context_window.used_percentage   セッションのコンテキスト使用率
#   .rate_limits.five_hour / .seven_day
#       .used_percentage          サブスク利用枠の消費率
#       .resets_at                リセット時刻 (unix 秒)
# rate_limits は API レスポンスヘッダ由来のため、最初の応答が返るまでは未設定 (-- 表示)。

input=$(cat)

US=$(printf '\037')

fields=$(printf '%s' "$input" | jq -r '
  [ (.model.display_name // "?")
  , (.effort.level // "")
  , (if .fast_mode then "1" else "" end)
  , (.workspace.current_dir // .cwd // "")
  , (.worktree.branch // "")
  , (.context_window.used_percentage // -1)
  , (.rate_limits.five_hour.used_percentage // -1)
  , (.rate_limits.five_hour.resets_at // 0)
  , (.rate_limits.seven_day.used_percentage // -1)
  , (.rate_limits.seven_day.resets_at // 0)
  , (.vim.mode // "")
  , (.context_window.used_tokens // .context_window.used // -1)
  , (.context_window.total_tokens // .context_window.total // .context_window.size // -1)
  ] | map(tostring) | join("")' 2>/dev/null)

IFS="$US" read -r model effort fast cwd wt_branch ctx_pct h5_pct h5_reset d7_pct d7_reset vim_mode ctx_used ctx_total <<< "$fields"

[ -n "$model" ] || model="?"

# ---- colors ----
R=$'\033[0m'; DIM=$'\033[2m'
C_MODEL=$'\033[1;36m'; C_EFFORT=$'\033[0;35m'; C_DIR=$'\033[0;34m'; C_BRANCH=$'\033[0;35m'
C_OK=$'\033[0;32m'; C_WARN=$'\033[0;33m'; C_HOT=$'\033[0;31m'

# 使用率 (0-100 の整数) に応じた色
pct_color() {
  if   [ "$1" -ge 90 ]; then printf '%s' "$C_HOT"
  elif [ "$1" -ge 70 ]; then printf '%s' "$C_WARN"
  else                       printf '%s' "$C_OK"
  fi
}

# 小数の使用率を整数に丸める。未取得 (-1) なら空文字を返す。
round_pct() {
  case "$1" in
    ''|-1|-1.*) return 1 ;;
  esac
  printf '%.0f' "$1" 2>/dev/null
}

# unix 秒までの残り時間を人が読める形に
fmt_until() {
  local target=$1 now rem d h m
  now=$(date +%s)
  rem=$(( target - now ))
  [ "$rem" -lt 0 ] && rem=0
  d=$(( rem / 86400 )); h=$(( (rem % 86400) / 3600 )); m=$(( (rem % 3600) / 60 ))
  if   [ "$d" -gt 0 ]; then printf '%dd%dh' "$d" "$h"
  elif [ "$h" -gt 0 ]; then printf '%dh%02dm' "$h" "$m"
  else                      printf '%dm' "$m"
  fi
}

# 利用枠セグメント: "5h 12% 4h12m"
limit_seg() {
  local label=$1 pct=$2 reset=$3 n c
  if ! n=$(round_pct "$pct"); then
    printf '%s%s --%s' "$DIM" "$label" "$R"
    return
  fi
  c=$(pct_color "$n")
  printf '%s%s%s %s%d%%%s' "$DIM" "$label" "$R" "$c" "$n" "$R"
  if [ "${reset:-0}" -gt 0 ] 2>/dev/null; then
    printf ' %s%s%s' "$DIM" "$(fmt_until "$reset")" "$R"
  fi
}

# ---- model / effort / fast ----
seg_model="${C_MODEL}${model}${R}"
[ -n "$effort" ] && seg_model="${seg_model}${DIM}·${R}${C_EFFORT}${effort}${R}"
[ -n "$fast" ]   && seg_model="${seg_model} ${C_WARN}fast${R}"

# ---- directory ----
dir_disp="$cwd"
if [ -n "$HOME" ]; then
  case "$dir_disp" in
    "$HOME")   dir_disp="~" ;;
    "$HOME"/*) dir_disp="~/${dir_disp#"$HOME"/}" ;;
  esac
fi
# 長い場合は末尾 2 階層のみ
if [ ${#dir_disp} -gt 28 ]; then
  parent=$(basename "$(dirname "$dir_disp")")
  dir_disp="…/${parent}/$(basename "$dir_disp")"
fi
seg_dir="${C_DIR}${dir_disp}${R}"

# ---- branch ----
branch="$wt_branch"
if [ -z "$branch" ] && [ -n "$cwd" ] && [ -d "$cwd" ]; then
  branch=$(git -C "$cwd" symbolic-ref --quiet --short HEAD 2>/dev/null) \
    || branch=$(git -C "$cwd" rev-parse --short HEAD 2>/dev/null) \
    || branch=""
fi
[ -n "$branch" ] && seg_dir="${seg_dir} ${C_BRANCH}${branch}${R}"

# ---- context window ----
# 1M ウィンドウでは % が低くても 1 コールあたりの再読み込み量は大きい。
# (例: 33% = 334k → キャッシュ読みだけで 1 コール $0.17)
# そこで % ではなく絶対トークン数を主表示にし、色もそちらで決める。
ctx_tok=""
case "$ctx_used" in
  ''|-1|-1.*) ;;
  *) ctx_tok=$(printf '%.0f' "$ctx_used" 2>/dev/null) ;;
esac
if [ -z "$ctx_tok" ] && round_pct "$ctx_pct" >/dev/null; then
  win="$ctx_total"
  case "$win" in ''|-1|-1.*|0) win=1000000 ;; esac
  ctx_tok=$(awk -v p="$ctx_pct" -v w="$win" 'BEGIN{printf "%.0f", p*w/100}' 2>/dev/null)
fi

# 絶対量のしきい値: 150k で注意、300k で /clear を促す
ctx_color() {
  if   [ "$1" -ge 300000 ]; then printf '%s' "$C_HOT"
  elif [ "$1" -ge 150000 ]; then printf '%s' "$C_WARN"
  else                           printf '%s' "$C_OK"
  fi
}
fmt_tok() {
  awk -v t="$1" 'BEGIN{ if (t>=1000000) printf "%.2fM", t/1000000; else printf "%dk", int(t/1000+0.5) }'
}

if [ -n "$ctx_tok" ] && [ "$ctx_tok" -gt 0 ] 2>/dev/null; then
  c=$(ctx_color "$ctx_tok")
  seg_ctx="${DIM}ctx${R} ${c}$(fmt_tok "$ctx_tok")${R}"
  if ctx_n=$(round_pct "$ctx_pct"); then
    seg_ctx="${seg_ctx}${DIM} ${ctx_n}%${R}"
  fi
  [ "$ctx_tok" -ge 300000 ] && seg_ctx="${seg_ctx} ${C_HOT}/clear?${R}"
elif ctx_n=$(round_pct "$ctx_pct"); then
  c=$(pct_color "$ctx_n")
  seg_ctx="${DIM}ctx${R} ${c}${ctx_n}%${R}"
else
  seg_ctx="${DIM}ctx --${R}"
fi

# ---- subscription limits ----
seg_5h=$(limit_seg "5h" "$h5_pct" "$h5_reset")
seg_7d=$(limit_seg "7d" "$d7_pct" "$d7_reset")

# ---- assemble ----
SEP="${DIM} │ ${R}"
out="${seg_model}${SEP}${seg_dir}${SEP}${seg_ctx}${SEP}${seg_5h}${SEP}${seg_7d}"
[ -n "$vim_mode" ] && out="${out}${DIM} [${vim_mode}]${R}"

printf '%s' "$out"
