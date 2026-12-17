#!/usr/bin/env bash
# Sends a Short's files (the folder from the "shorts" branch) to your Telegram bot chat, so uploading by hand is easy:
# the two videos and two images as files (original quality, not recompressed), then the title and caption as text to copy.
# Usage: bash shorts/send_telegram.sh /tmp/short   (ONLY=tiktok.mp4 resends just the files whose name contains that text)
# Env: TELEGRAM_BOT_TOKEN (the alerts bot), TELEGRAM_UPLOAD_CHAT_ID (optional: who gets the files),
#      else the FIRST id in TELEGRAM_CHAT_ID (the owner) — never the whole alert list.
set -uo pipefail
DIR="${1:?folder with the Short files}"
TOKEN="${TELEGRAM_BOT_TOKEN:-}"
CHAT="${TELEGRAM_UPLOAD_CHAT_ID:-}"
if [ -z "$CHAT" ]; then CHAT="$(printf '%s' "${TELEGRAM_CHAT_ID:-}" | tr ',; ' '\n\n\n' | grep -m1 -E '^-?[0-9]+$' || true)"; fi
if [ -z "$TOKEN" ] || [ -z "$CHAT" ]; then echo "Telegram: TELEGRAM_BOT_TOKEN / chat id not set — skipped"; exit 0; fi
API="https://api.telegram.org/bot${TOKEN}"
SLUG="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["slug"])' "$DIR/meta.json")"
TITLE="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["title"])' "$DIR/meta.json")"
fails=0
send() {   # $1 file, $2 caption
  local f="$DIR/$1"
  [ -f "$f" ] || { echo "Telegram: $1 missing — skipped"; return; }
  if [ -n "${ONLY:-}" ] && [[ "$1" != *"$ONLY"* ]]; then return; fi
  local out="" try
  for try in 1 2 3; do   # retry: a big upload sometimes gets no reply
    out="$(curl -sS --max-time 300 -F "chat_id=$CHAT" --form-string "caption=$2" -F "document=@$f" "$API/sendDocument" 2>&1)"
    printf '%s' "$out" | grep -q '"ok":true' && { echo "Telegram: sent $1"; return; }
    sleep $((try * 10))
  done
  echo "::warning::Telegram: $1 not sent: $(printf '%s' "$out" | sed "s/$TOKEN/***/g" | head -c 300)"; fails=$((fails+1))
}
send "$SLUG-short-youtube.mp4"      "▶️ YouTube Short · $TITLE"
send "$SLUG-thumbnail-youtube.png"  "🖼 YouTube thumbnail"
send "$SLUG-short-tiktok.mp4"       "🎵 TikTok video"
send "$SLUG-cover-tiktok.png"       "🖼 TikTok cover"
[ -n "${ONLY:-}" ] && { [ "$fails" -eq 0 ]; exit; }
# title + caption as plain text (Telegram text limit 4096)
TEXT="$(python3 -c 'import json,sys;m=json.load(open(sys.argv[1]));print(("TITLE:\n"+m["title"]+"\n\nCAPTION:\n"+m["caption"])[:4000])' "$DIR/meta.json")"
out="$(curl -sS --max-time 60 --form-string "chat_id=$CHAT" --form-string "text=$TEXT" --form-string "disable_web_page_preview=true" "$API/sendMessage")"
if printf '%s' "$out" | grep -q '"ok":true'; then echo "Telegram: sent title + caption"; else echo "::warning::Telegram: caption not sent: $(printf '%s' "$out" | head -c 300)"; fails=$((fails+1)); fi
[ "$fails" -eq 0 ] || exit 1
