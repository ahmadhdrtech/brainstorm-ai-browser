// Disuntikkan ke setiap panel AI. Tugasnya:
// 1. Menangkap shortcut app (yang bisa diatur di Pengaturan) walau fokus sedang di dalam situs AI.
// 2. Mode navigasi ala vim: kursor keluar dari kolom ketik, tombol dipakai untuk pindah panel.
// 3. Memberi tahu app saat panel ini mulai dipakai (supaya panel aktif ikut berpindah).
// Script ini TIDAK membaca isi chat, dan TIDAK mengetik atau mengirim apa pun ke situs AI.
// Logika pencocokan tombol harus sama dengan src/core/keys.ts.
(function () {
  if (window.__bab) return;

  var HOST = "https://__SIGNAL_HOST__/";
  var keymap = __KEYMAP__;
  var nav = false;
  var lastCombo = null;
  var lastTime = 0;
  var lastEditable = null;
  var DOUBLE_MS = 450;
  var NAV_ACTIONS = /^nav-/;

  function signal(action) {
    try {
      window.open(HOST + action, "_blank");
    } catch (_) {}
  }

  var CODE_NAMES = {
    Equal: "=", Minus: "-", BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".",
    Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", Backquote: "`",
    NumpadAdd: "=", NumpadSubtract: "-", Space: "Space",
  };

  function keyName(e) {
    var c = e.code || "";
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit[0-9]$/.test(c)) return c.slice(5);
    if (/^Numpad[0-9]$/.test(c)) return c.slice(6);
    if (CODE_NAMES[c]) return CODE_NAMES[c];
    if (e.key === " ") return "Space";
    return e.key;
  }

  function comboOf(e) {
    var k = keyName(e);
    if (!k || k === "Control" || k === "Shift" || k === "Alt" || k === "Meta") return null;
    var parts = [];
    if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    parts.push(k);
    return parts.join("+");
  }

  function find(combo, wantNav) {
    for (var action in keymap) {
      if (NAV_ACTIONS.test(action) !== wantNav || action === "nav-enter") continue;
      var list = keymap[action] || [];
      for (var i = 0; i < list.length; i++) if (list[i] === combo) return action;
    }
    return null;
  }

  function isEditable(el) {
    if (!el || el === document.body) return false;
    if (el.isContentEditable) return true;
    var tag = el.tagName;
    if (tag === "TEXTAREA") return true;
    if (tag === "INPUT") return !/^(button|checkbox|radio|submit|reset|file|image|range|color)$/i.test(el.type);
    return false;
  }

  function leaveInput() {
    var el = document.activeElement;
    if (isEditable(el)) {
      lastEditable = el;
      el.blur();
    }
  }

  function visible(el) {
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  window.__bab = {
    setNav: function (on) {
      nav = !!on;
      if (nav) leaveInput();
    },
    setKeymap: function (k) {
      keymap = k || {};
    },
    focusInput: function () {
      nav = false;
      var target = lastEditable && lastEditable.isConnected && visible(lastEditable) ? lastEditable : null;
      if (!target) {
        var all = document.querySelectorAll('textarea, [contenteditable="true"], input[type="text"], input:not([type])');
        for (var i = all.length - 1; i >= 0; i--) if (visible(all[i])) { target = all[i]; break; }
      }
      if (target) target.focus();
    },
  };

  window.addEventListener(
    "keydown",
    function (e) {
      var combo = comboOf(e);
      if (!combo) return;
      var now = Date.now();
      var pair = lastCombo === combo && now - lastTime < DOUBLE_MS ? combo + " " + combo : null;
      lastCombo = combo;
      lastTime = now;

      var action = null;
      if (!nav && pair && (keymap["nav-enter"] || []).indexOf(pair) >= 0) action = "nav-enter";
      else if (!nav && (keymap["nav-enter"] || []).indexOf(combo) >= 0) action = "nav-enter";
      if (!action && nav) action = find(combo, true);
      if (!action) action = find(combo, false);

      if (action) {
        e.preventDefault();
        e.stopImmediatePropagation();
        lastCombo = null;
        if (action === "nav-enter") window.__bab.setNav(true);
        if (action === "nav-exit") nav = false;
        if (action === "nav-insert") window.__bab.focusInput();
        signal(action);
        return;
      }

      // Di mode navigasi, tombol ketik ditahan supaya situs tidak otomatis memfokuskan kolom chat.
      // Tombol gulir (panah, PageUp/Down, Home/End, Space) tetap jalan.
      if (nav && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var k = e.key;
        var scroll = /^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End| )$/.test(k);
        if (!scroll) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      }
    },
    true
  );

  // Situs kadang memfokuskan ulang kolom chat sendiri; di mode navigasi kita lepas lagi.
  window.addEventListener(
    "focusin",
    function (e) {
      if (nav && isEditable(e.target)) {
        lastEditable = e.target;
        e.target.blur();
      }
    },
    true
  );

  // Klik di panel = mulai dipakai. Kalau sedang mode navigasi, klik berarti mau mengetik lagi.
  var announced = false;
  window.addEventListener("blur", function () {
    announced = false;
  });
  window.addEventListener(
    "pointerdown",
    function () {
      if (nav) {
        nav = false;
        signal("nav-exit");
      }
      if (announced) return;
      announced = true;
      signal("active");
    },
    true
  );
})();
