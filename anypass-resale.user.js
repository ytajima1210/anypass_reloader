// ==UserScript==
// @name         Anypass Resale Watcher
// @version      1.0.0
// @description  store.anypass.jp のリセール一覧を自動リロードし、条件に合うチケットを開きます
// @match        https://store.anypass.jp/resale-list*
// @match        https://store.anypass.jp/resale/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// ===== 設定ファイル =====
// 値を変更したら、chrome://extensions で拡張機能の「更新(↻)」を押してください。
var CONFIG = {
  // 検索フリーワード
  free_word: "LUNA SEA",

  // 公演日（例: "2026/12/20"。年を省略して "12/20" も可）
  // 複数指定する場合は配列: ["2026/12/20", "2026/12/21"]
  // 空文字なら公演日はチェックしない
  p_date: "2026/12/20",

  // 購入枚数（例: 2）。null または空文字なら枚数はチェックしない
  num_of_ticket: 1,

  // 席種（例: "S指定席"）。チケットの席種表示と完全に一致するものだけを対象にする
  // 複数指定する場合は配列: ["S指定席", "A指定席"]
  // 空文字なら席種はチェックしない
  seat_type: "一般指定席",

  // リロード間隔（秒）。未設定・不正値の場合はデフォルト 4 秒
  reload_time: 6,

  // デバッグフラグ（0: デバッグOFF・本番モード / 1: デバッグモード）
  // デバッグモードでは、チケット詳細ページへ移動する直前に、対象チケットの情報をダイアログで表示する
  debug: 1
};

(function () {
  "use strict";

  // 念のため対象ページ以外では何もしない
  if (location.hostname !== "store.anypass.jp" || !location.pathname.startsWith("/resale-list")) {
    return;
  }

  // 設定の読み込み：設定画面（option.html）で保存した値 → なければ config.js の値
  var fileCfg = (typeof CONFIG !== "undefined" && CONFIG) || {};
  var hasStorage = typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync;
  if (hasStorage) {
    chrome.storage.sync.get("settings", function (data) {
      run(Object.assign({}, fileCfg, (data && data.settings) || {}));
    });
  } else {
    // ユーザースクリプト版は config.js（ファイル先頭の CONFIG）の値だけを使う
    run(fileCfg);
  }

  function run(cfg) {
    var DEFAULT_RELOAD_SEC = 4;
    var FILTER_ATTEMPT_KEY = "arw_filter_attempts";
    var STOP_KEY = "arw_stopped";
    var MAX_FILTER_ATTEMPTS = 2;
    var LIST_WAIT_MS = 3000; // 一覧の描画を待つ最大時間

    var reloadSec = Number(cfg.reload_time);
    if (!isFinite(reloadSec) || reloadSec <= 0) reloadSec = DEFAULT_RELOAD_SEC;

    var freeWord = cfg.free_word == null ? "" : String(cfg.free_word).trim();
    var wantDates = [].concat(cfg.p_date == null ? [] : cfg.p_date)
      .map(function (d) { return String(d).trim(); })
      .filter(Boolean)
      .map(parseDate)
      .filter(Boolean);
    var wantNum = cfg.num_of_ticket === null || cfg.num_of_ticket === "" || cfg.num_of_ticket === undefined
      ? null
      : parseInt(cfg.num_of_ticket, 10);
    if (wantNum !== null && isNaN(wantNum)) wantNum = null;
    var wantSeats = [].concat(cfg.seat_type == null ? [] : cfg.seat_type)
      .map(normalizeSeat)
      .filter(Boolean);
    // デバッグフラグ（0: 本番モード / 1: デバッグモード）
    var debugMode = Number(cfg.debug) === 1;

    // ---------- ステータス表示 ----------
    var badge = document.createElement("div");
    badge.style.cssText =
      "position:fixed;right:8px;bottom:8px;z-index:2147483647;padding:8px 10px;" +
      "background:rgba(0,0,0,.8);color:#fff;font:12px/1.4 sans-serif;border-radius:6px;max-width:80vw;";
    var badgeText = document.createElement("span");
    var stopBtn = document.createElement("button");
    stopBtn.style.cssText = "margin-left:8px;padding:2px 8px;font-size:12px;cursor:pointer;";
    badge.appendChild(badgeText);
    badge.appendChild(stopBtn);
    document.body.appendChild(badge);

    function status(msg) {
      badgeText.textContent = "[Resale Watcher] " + msg;
      console.log("[Resale Watcher]", msg);
    }

    function isStopped() {
      try { return sessionStorage.getItem(STOP_KEY) === "1"; } catch (e) { return false; }
    }
    function renderStopBtn() {
      stopBtn.textContent = isStopped() ? "再開" : "停止";
    }
    stopBtn.addEventListener("click", function () {
      try {
        if (isStopped()) {
          sessionStorage.removeItem(STOP_KEY);
          location.reload();
        } else {
          sessionStorage.setItem(STOP_KEY, "1");
          clearTimeout(reloadTimer);
          status("停止中");
        }
      } catch (e) {}
      renderStopBtn();
    });
    renderStopBtn();

    if (isStopped()) {
      status("停止中（「再開」で監視を再開）");
      return;
    }

    // ---------- ユーティリティ ----------
    function textOf(el) {
      return el ? (el.textContent || "").replace(/\s+/g, " ").trim() : "";
    }

    // "2026/12/20(土)" "2026年12月20日" "12/20" などを {y, m, d} に変換
    function parseDate(str) {
      var nums = String(str).match(/\d+/g);
      if (!nums) return null;
      nums = nums.map(Number);
      if (nums.length >= 3 && nums[0] > 31) return { y: nums[0], m: nums[1], d: nums[2] };
      if (nums.length >= 2) return { y: null, m: nums[0], d: nums[1] };
      return null;
    }

    function dateMatches(siteDateText) {
      if (wantDates.length === 0) return true;
      var site = parseDate(siteDateText);
      if (!site) return false;
      return wantDates.some(function (w) {
        if (w.m !== site.m || w.d !== site.d) return false;
        if (w.y && site.y && w.y !== site.y) return false;
        return true;
      });
    }

    function numMatches(siteNumText) {
      if (wantNum === null) return true;
      var m = String(siteNumText).match(/\d+/);
      return !!m && parseInt(m[0], 10) === wantNum;
    }

    // 未ログイン時はヘッダーに「ログイン／利用登録」ボタン（/login へのリンク）が表示される
    function isLoggedIn() {
      var loginLink = document.querySelector(
        '.header a.menu__button[href$="/login"], .header .nav__container a[href$="/login"]'
      );
      return !loginLink;
    }

    // 席種の比較用に、全角英数→半角（NFKC）・空白の除去をそろえる
    function normalizeSeat(s) {
      var str = String(s == null ? "" : s);
      if (str.normalize) str = str.normalize("NFKC");
      return str.replace(/\s+/g, "");
    }

    // 席種の判定
    // - 設定で席種が指定されていない場合は判定しない（常に一致扱い）
    // - チケットに席種の表示がない（span.seat-icon が無い・空）場合も、席種の設定は無視する（一致扱い）
    function seatMatches(siteSeatText) {
      if (wantSeats.length === 0) return true;
      var site = normalizeSeat(siteSeatText);
      if (site === "") return true;
      return wantSeats.indexOf(site) !== -1;
    }

    var reloadTimer = null;
    function scheduleReload(reason) {
      if (!isLoggedIn()) {
        status(reason + " → 未ログインのためリロードしません（ログイン後にこのページを開き直してください）");
        return;
      }
      status(reason + " → " + reloadSec + "秒後にリロード");
      reloadTimer = setTimeout(function () {
        if (!isStopped()) location.reload();
      }, reloadSec * 1000);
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

    function setInputValue(input, value) {
      var proto = Object.getPrototypeOf(input);
      var desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(input, value);
      else input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }

    // ---------- 検索条件の判定 ----------
    // 検索フォームは POST 送信のため URL に条件は残らない。
    // 検索後のページではフォームに現在の条件が入って表示されるので、フォームの値で判定する。
    var SEARCH_FORM_SELECTOR = "#resale_sidebar_pc_search_form";

    function getSearchForm() {
      return document.querySelector(SEARCH_FORM_SELECTOR);
    }

    // フリーワード欄はスマホ用（#free_word_input, form属性でフォームに属する）と
    // PC用（#free_word_input_pc）の2つがある
    function getFreeWordInputs() {
      var form = getSearchForm();
      var list = Array.prototype.slice.call(document.querySelectorAll('input[name="free_word"]'));
      if (form) {
        var inForm = list.filter(function (el) { return el.form === form; });
        if (inForm.length) return inForm;
      }
      return list;
    }

    function getTicketCountSelect() {
      var form = getSearchForm();
      return (form && form.querySelector('select[name="ticket_count"]')) ||
        document.querySelector('select[name="ticket_count"]');
    }

    // 購入枚数の選択肢は「指定なし / 1 / 2 / 3（3枚以上）」
    function wantTicketCountValue() {
      if (wantNum === null) return "";
      return String(Math.min(wantNum, 3));
    }

    function getEventSelect() {
      var form = getSearchForm();
      return (form && form.querySelector('select[name="search_event"]')) ||
        document.querySelector('select[name="search_event"]');
    }

    // 公演（イベント）の選択肢の文字列から日付を取り出す。例: "LUNA SEA 2026/12/12 17:00 兵庫県"
    function eventDateOf(text) {
      var m = String(text).match(/(\d{4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})/);
      return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
    }

    function sameDate(w, site) {
      if (!site || w.m !== site.m || w.d !== site.d) return false;
      return !(w.y && site.y && w.y !== site.y);
    }

    // 設定の公演日に一致する公演の選択肢（value）を決める。
    // 戻り値: { value: "1004040" } 一意に決まった / { value: "" } 公演日の指定なし / { value: null, reason } 決められない
    function resolveEvent() {
      if (wantDates.length === 0) return { value: "" };
      var sel = getEventSelect();
      if (!sel) return { value: null, reason: "公演の選択欄が見つかりません" };

      var opts = Array.prototype.filter.call(sel.options, function (o) { return o.value !== ""; });
      var byDate = opts.filter(function (o) {
        var d = eventDateOf(textOf(o));
        return wantDates.some(function (w) { return sameDate(w, d); });
      });
      if (byDate.length === 0) return { value: null, reason: "公演日に一致する公演が選択肢にありません" };

      // 同じ日に複数の公演がある場合は、フリーワード（アーティスト名など）を含むものに絞る
      var candidates = byDate;
      if (byDate.length > 1 && freeWord) {
        var fw = normalizeSeat(freeWord).toLowerCase();
        var byWord = byDate.filter(function (o) {
          return normalizeSeat(textOf(o)).toLowerCase().indexOf(fw) !== -1;
        });
        if (byWord.length) candidates = byWord;
      }
      if (candidates.length > 1) {
        return { value: null, reason: "公演日に一致する公演が複数あるため公演は指定しません" };
      }
      return { value: candidates[0].value, label: textOf(candidates[0]) };
    }

    var wantEvent = null; // main() の最初で resolveEvent() の結果を入れる

    function isFilterApplied() {
      var inputs = getFreeWordInputs();
      var currentWord = inputs.length ? inputs[inputs.length - 1].value.trim() : "";
      if (currentWord !== freeWord) return false;

      var sel = getTicketCountSelect();
      if (sel && sel.value !== wantTicketCountValue()) return false;

      var ev = getEventSelect();
      if (ev && wantEvent && wantEvent.value !== null && ev.value !== wantEvent.value) return false;

      var check = document.querySelector('[name="resale_item_not_being_purchased"]');
      if (check && !check.checked) return false;

      return true;
    }

    function getFilterAttempts() {
      try { return parseInt(sessionStorage.getItem(FILTER_ATTEMPT_KEY) || "0", 10) || 0; } catch (e) { return 0; }
    }
    function setFilterAttempts(n) {
      try { sessionStorage.setItem(FILTER_ATTEMPT_KEY, String(n)); } catch (e) {}
    }

    async function applyFilter() {
      var openBtn = document.getElementById("js-ticket__filler");
      if (!openBtn) {
        status("チケット絞り込みボタンが見つかりません");
        return false;
      }
      openBtn.click();

      var inputs = await waitFor(function () {
        var l = getFreeWordInputs();
        return l.length ? l : null;
      }, 3000);
      if (!inputs) {
        status("フリーワード入力欄が見つかりません");
        return false;
      }
      inputs.forEach(function (el) { setInputValue(el, freeWord); });
      var input = inputs[inputs.length - 1];

      var sel = getTicketCountSelect();
      if (sel) {
        var want = wantTicketCountValue();
        var hasOption = Array.prototype.some.call(sel.options, function (o) { return o.value === want; });
        if (hasOption) setInputValue(sel, want);
        else status("購入枚数の選択肢「" + want + "」がありません");
      } else {
        status("購入枚数の選択欄が見つかりません");
      }

      // 公演日 → 公演（イベント）の選択
      var evSel = getEventSelect();
      if (evSel && wantEvent && wantEvent.value !== null) {
        setInputValue(evSel, wantEvent.value);
      } else if (wantEvent && wantEvent.reason) {
        status(wantEvent.reason);
        await sleep(800);
      }

      var check = document.querySelector('[name="resale_item_not_being_purchased"]');
      if (check) {
        if (!check.checked) check.click();
        if (!check.checked) {
          check.checked = true;
          check.dispatchEvent(new Event("change", { bubbles: true }));
        }
      } else {
        status("「購入手続き中は除く」チェックボックスが見つかりません");
      }

      var scope = input.closest("form") || document;
      var searchBtn =
        scope.querySelector("button.button__element.inverted") ||
        document.querySelector("button.button__element.inverted");
      if (!searchBtn) {
        status("検索ボタンが見つかりません");
        return false;
      }
      await sleep(200);
      status("検索条件を設定して検索します");
      searchBtn.click();
      return true;
    }

    // ---------- チケット検索 ----------
    function findTarget() {
      var items = document.querySelectorAll("a.item.resale-list-item");
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        var dateEl = item.querySelector("p.date span[wovn-ignore]") || item.querySelector("p.date");
        var numEl = item.querySelector("span.ticket-info span[wovn-ignore]") || item.querySelector("span.ticket-info");
        var seatEl = item.querySelector("span.seat-icon span[wovn-ignore]") || item.querySelector("span.seat-icon");
        var dateText = textOf(dateEl);
        var numText = textOf(numEl);
        var seatText = textOf(seatEl);
        // 一覧の上から順に見るので、最初に条件を満たしたもの＝該当する席種の先頭のチケット
        if (dateMatches(dateText) && numMatches(numText) && seatMatches(seatText)) {
          return {
            item: item,
            title: textOf(item.querySelector("p.title")),
            date: dateText,
            num: numText,
            seat: seatText,
            count: items.length
          };
        }
      }
      return { item: null, count: items.length };
    }

    // ---------- メイン ----------
    async function main() {
      wantEvent = resolveEvent();
      if (!isLoggedIn()) {
        // 未ログイン時は検索条件の自動設定をしない
      } else if (!isFilterApplied()) {
        var attempts = getFilterAttempts();
        if (attempts < MAX_FILTER_ATTEMPTS) {
          setFilterAttempts(attempts + 1);
          var ok = await applyFilter();
          // 検索で画面遷移する場合はここで新しいページに切り替わる。
          // 遷移しない（非同期で一覧更新される）場合に備えて少し待ってから一覧チェックへ進む
          if (ok) await sleep(1500);
        } else {
          status("検索条件の自動設定をスキップ（試行上限）");
        }
      } else {
        setFilterAttempts(0);
      }

      // 一覧の描画を待つ
      await waitFor(function () {
        return document.querySelector("a.item.resale-list-item");
      }, LIST_WAIT_MS);

      var result = findTarget();
      if (result.item) {
        var href = result.item.getAttribute("href");
        status("対象チケット発見！ 公演日: " + result.date + " / 枚数: " + result.num + " / 席種: " + (result.seat || "（表示なし）"));
        clearTimeout(reloadTimer);
        try { sessionStorage.removeItem(FILTER_ATTEMPT_KEY); } catch (e) {}

        // デバッグモード：チケット詳細ページへ移動する直前に、対象チケットの情報をダイアログで表示
        if (debugMode) {
          var lines = [
            "【デバッグ】対象チケットが見つかりました",
            "",
            "ライブタイトル: " + (result.title || "（不明）"),
            "公演日: " + result.date
          ];
          if (result.seat) lines.push("席種: " + result.seat); // 席種が存在する場合のみ
          lines.push("枚数: " + result.num);
          // 遷移先URL（? 以降のパラメータと # 以降を除いたもの）
          var destUrl = "（不明）";
          if (href) {
            try {
              var u = new URL(href, location.href);
              destUrl = u.origin + u.pathname;
            } catch (e) {
              destUrl = String(href).split(/[?#]/)[0];
            }
          }
          lines.push("遷移先URL: " + destUrl);
          alert(lines.join("\n"));
        }

        // 詳細ページ（detail.js）に「この拡張機能が開いたページ」であることを伝える
        if (href) {
          try {
            sessionStorage.setItem("arw_pending_detail", JSON.stringify({
              path: new URL(href, location.href).pathname,
              time: Date.now(),
              debug: debugMode // 詳細ページでもデバッグモードのダイアログを出すため
            }));
          } catch (e) {}
        }

        result.item.click();
        // click で遷移しなかった場合の保険
        setTimeout(function () {
          if (href && location.href.indexOf("/resale-list") !== -1) {
            location.href = new URL(href, location.href).href;
          }
        }, 1000);
        return;
      }

      scheduleReload("対象なし（一覧 " + result.count + " 件）");
    }

    main().catch(function (e) {
      console.error(e);
      scheduleReload("エラー: " + e.message);
    });
  }
})();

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
