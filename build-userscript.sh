#!/bin/sh
# config.js・content.js・detail.js を結合して、スマホ用ユーザースクリプトを生成します。
cd "$(dirname "$0")"
OUT=anypass-resale.user.js
{
  cat <<'EOF'
// ==UserScript==
// @name         Anypass Resale Watcher
// @version      1.0.0
// @description  store.anypass.jp のリセール一覧を自動リロードし、条件に合うチケットを開きます
// @match        https://store.anypass.jp/resale-list*
// @match        https://store.anypass.jp/resale/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

EOF
  cat config.js
  echo
  cat content.js
  echo
  cat detail.js
} > "$OUT"
echo "generated: $OUT"
