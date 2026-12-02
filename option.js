(function () {
  "use strict";

  var STORAGE_KEY = "settings";
  var DEFAULTS = (typeof CONFIG !== "undefined" && CONFIG) || {};

  var form = document.getElementById("form");
  var fields = {
    free_word: document.getElementById("free_word"),
    p_date: document.getElementById("p_date"),
    num_of_ticket: document.getElementById("num_of_ticket"),
    seat_type: document.getElementById("seat_type"),
    reload_time: document.getElementById("reload_time"),
    debug: document.getElementById("debug")
  };
  var statusEl = document.getElementById("status");
  var statusTimer = null;

  function showStatus(msg, type) {
    statusEl.textContent = msg;
    statusEl.className = type || "";
    clearTimeout(statusTimer);
    if (type === "ok") {
      statusTimer = setTimeout(function () { statusEl.textContent = ""; }, 3000);
    }
  }

  function fill(cfg) {
    fields.free_word.value = cfg.free_word == null ? "" : cfg.free_word;
    fields.p_date.value = [].concat(cfg.p_date == null ? [] : cfg.p_date).join(", ");
    fields.num_of_ticket.value = cfg.num_of_ticket == null ? "" : cfg.num_of_ticket;
    fields.seat_type.value = [].concat(cfg.seat_type == null ? [] : cfg.seat_type).join(", ");
    fields.reload_time.value = cfg.reload_time == null ? "" : cfg.reload_time;
    fields.debug.value = Number(cfg.debug) === 1 ? "1" : "0";
  }

  // 入力値を検証して設定オブジェクトにする。エラー時は文字列を返す
  function collect() {
    var dates = fields.p_date.value.split(/[,、]/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    for (var i = 0; i < dates.length; i++) {
      if ((dates[i].match(/\d+/g) || []).length < 2) {
        return "公演日「" + dates[i] + "」は月と日を含めて入力してください。";
      }
    }

    var numRaw = fields.num_of_ticket.value.trim();
    var num = null;
    if (numRaw !== "") {
      num = Number(numRaw);
      if (!Number.isInteger(num) || num < 1) return "購入枚数は 1 以上の整数で入力してください。";
    }

    var reloadRaw = fields.reload_time.value.trim();
    var reload = null;
    if (reloadRaw !== "") {
      reload = Number(reloadRaw);
      if (!isFinite(reload) || reload <= 0) return "リロード間隔は 0 より大きい数値で入力してください。";
    }

    var seats = fields.seat_type.value.split(/[,、]/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    return {
      free_word: fields.free_word.value.trim(),
      p_date: dates.length <= 1 ? (dates[0] || "") : dates,
      num_of_ticket: num,
      seat_type: seats.length <= 1 ? (seats[0] || "") : seats,
      debug: fields.debug.value === "1" ? 1 : 0,
      reload_time: reload
    };
  }

  chrome.storage.sync.get(STORAGE_KEY, function (data) {
    var saved = data && data[STORAGE_KEY];
    fill(Object.assign({}, DEFAULTS, saved || {}));
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var cfg = collect();
    if (typeof cfg === "string") {
      showStatus(cfg, "err");
      return;
    }
    var obj = {};
    obj[STORAGE_KEY] = cfg;
    chrome.storage.sync.set(obj, function () {
      if (chrome.runtime.lastError) {
        showStatus("保存に失敗しました: " + chrome.runtime.lastError.message, "err");
      } else {
        showStatus("保存しました", "ok");
      }
    });
  });

  document.getElementById("reset").addEventListener("click", function () {
    chrome.storage.sync.remove(STORAGE_KEY, function () {
      fill(DEFAULTS);
      showStatus("config.js の値に戻しました", "ok");
    });
  });
})();
