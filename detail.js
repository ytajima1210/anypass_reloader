// チケット詳細ページ（https://store.anypass.jp/resale/{ID}）用の処理
// 2つの同意チェックボックスを ON にして「購入手続きへ」ボタンをクリックする
(function () {
  "use strict";

  // 対象ページ（/resale/{ID}）以外では何もしない。/resale-list は対象外
  if (location.hostname !== "store.anypass.jp" || !/^\/resale\/[^\/]+\/?$/.test(location.pathname)) {
    return;
  }

  var PENDING_KEY = "arw_pending_detail"; // 一覧ページ（content.js）が遷移直前にセットする
  var STOP_KEY = "arw_stopped";
  var PENDING_MAX_AGE_MS = 2 * 60 * 1000;
  var WAIT_ELEMENT_MS = 10000;
  var WAIT_ENABLED_MS = 5000;

  // 同意するチェックボックスの文言（div.label の文字列）
  var AGREE_LABELS = [
    "上記の個別規約に同意する",
    "未成年者の購入に同意する"
  ];

  function normPath(p) {
    return String(p).replace(/\/+$/, "");
  }

  // この拡張機能がリセール一覧から開いたページのときだけ動かす
  // （自分で詳細ページを開いたときに勝手に購入手続きへ進まないようにするため）
  var pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    sessionStorage.removeItem(PENDING_KEY);
  } catch (e) {}
  if (!pending || normPath(pending.path) !== normPath(location.pathname) ||
      Date.now() - (pending.time || 0) > PENDING_MAX_AGE_MS) {
    return;
  }
  try {
    if (sessionStorage.getItem(STOP_KEY) === "1") return;
  } catch (e) {}

  // ---------- ステータス表示 ----------
  var badge = document.createElement("div");
  badge.style.cssText =
    "position:fixed;right:8px;bottom:8px;z-index:2147483647;padding:8px 10px;" +
    "background:rgba(0,0,0,.8);color:#fff;font:12px/1.4 sans-serif;border-radius:6px;max-width:80vw;";
  (document.body || document.documentElement).appendChild(badge);
  function status(msg) {
    badge.textContent = "[Resale Watcher] " + msg;
    console.log("[Resale Watcher]", msg);
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }
  async function waitFor(fn, timeoutMs) {
    var end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      var v = fn();
      if (v) return v;
      await sleep(100);
    }
    return fn();
  }
  function textOf(el) {
    return el ? (el.textContent || "").replace(/\s+/g, "").trim() : "";
  }

  // div.label の文言から、その左（直前）にある checkbox を探す
  function findAgreeCheckbox(labelText) {
    var want = labelText.replace(/\s+/g, "");
    var labels = document.querySelectorAll(".terms_check div.label, div.label");
    for (var i = 0; i < labels.length; i++) {
      if (textOf(labels[i]) !== want) continue;
      var prev = labels[i].previousElementSibling;
      while (prev && !(prev.tagName === "INPUT" && prev.type === "checkbox")) {
        prev = prev.previousElementSibling;
      }
      if (prev) return prev;
      // 念のため：同じ label 要素の中の checkbox
      var container = labels[i].closest("label");
      var inLabel = container && container.querySelector('input[type="checkbox"]');
      if (inLabel) return inLabel;
    }
    return null;
  }

  function check(input) {
    if (input.checked) return;
    input.click(); // サイト側のイベント（ボタンの有効化など）を動かすため click で ON にする
    if (!input.checked) {
      input.checked = true;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  async function main() {
    status("同意チェックボックスを探しています…");

    var boxes = await waitFor(function () {
      var list = AGREE_LABELS.map(findAgreeCheckbox);
      return list.every(Boolean) ? list : null;
    }, WAIT_ELEMENT_MS);

    if (!boxes) {
      var missing = AGREE_LABELS.filter(function (t) { return !findAgreeCheckbox(t); });
      status("チェックボックスが見つかりません: " + missing.join(" / "));
      return;
    }

    boxes.forEach(check);
    status("同意チェックボックスを ON にしました");

    var button = await waitFor(function () {
      var b = document.getElementById("detail_submit");
      return b && !b.disabled ? b : null;
    }, WAIT_ENABLED_MS);

    if (!button) {
      var b = document.getElementById("detail_submit");
      status(b ? "「購入手続きへ」ボタンが有効になりません" : "「購入手続きへ」ボタンが見つかりません");
      return;
    }

    button.scrollIntoView({ block: "center" });

    // デバッグモード：クリックする直前にダイアログを表示（一覧ページの設定を目印経由で受け取る）
    if (pending.debug) {
      alert("【デバッグ】購入手続き画面へ遷移します。（ログインできてない場合は、ログイン画面へ遷移します）");
    }

    status("「購入手続きへ」をクリックします");
    button.click();
  }

  main().catch(function (e) {
    console.error(e);
    status("エラー: " + e.message);
  });
})();
