// Общий скрипт для всех страниц. Каждый блок проверяет, есть ли нужные элементы на странице.
(function () {
  var $ = function (s) { return document.querySelector(s); };

  // Безопасная работа с хранилищем: в изолированном превью оно может быть недоступно.
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };

  // 1. Тема: светлая / тёмная
  var root = document.documentElement;
  var theme = store.get("theme", window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  function applyTheme() { root.setAttribute("data-theme", theme); }
  applyTheme();
  var themeBtn = $("#theme");
  if (themeBtn) themeBtn.onclick = function () { theme = theme === "dark" ? "light" : "dark"; store.set("theme", theme); applyTheme(); };

  // 2. Счётчик
  var countEl = $("#count");
  if (countEl) {
    var n = store.get("count", 0);
    var draw = function () { countEl.textContent = n; store.set("count", n); };
    $("#plus").onclick = function () { n++; draw(); };
    $("#minus").onclick = function () { n--; draw(); };
    $("#reset").onclick = function () { n = 0; draw(); };
    draw();
  }

  // 3. Список дел
  var form = $("#todo-form");
  if (form) {
    var todos = store.get("todos", [{ t: "Открыть файл css/style.css", d: false }, { t: "Поменять цвет --accent", d: false }]);
    var list = $("#todo-list"), empty = $("#todo-empty"), input = $("#todo-input");
    var render = function () {
      list.innerHTML = "";
      todos.forEach(function (it, i) {
        var li = document.createElement("li");
        if (it.d) li.className = "done";
        var label = document.createElement("label");
        var cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = it.d;
        cb.onchange = function () { it.d = cb.checked; save(); };
        var span = document.createElement("span"); span.textContent = it.t; // textContent — без риска внедрения HTML
        label.appendChild(cb); label.appendChild(span);
        var del = document.createElement("button"); del.textContent = "✕"; del.title = "Удалить";
        del.onclick = function () { todos.splice(i, 1); save(); };
        li.appendChild(label); li.appendChild(del); list.appendChild(li);
      });
      empty.style.display = todos.length ? "none" : "block";
    };
    var save = function () { store.set("todos", todos); render(); };
    var addTodo = function () {
      var v = input.value.trim();
      if (!v) return;
      todos.push({ t: v, d: false }); input.value = ""; save();
    };
    $("#todo-add").onclick = addTodo;
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); addTodo(); }
    });
    form.onsubmit = function (e) { e.preventDefault(); addTodo(); };
    render();
  }

  // 4. Случайная цитата (данные из js/quotes.js)
  var quoteEl = $("#quote");
  if (quoteEl && typeof QUOTES !== "undefined") {
    var last = -1;
    var showQuote = function () {
      var i; do { i = Math.floor(Math.random() * QUOTES.length); } while (i === last && QUOTES.length > 1);
      last = i; quoteEl.textContent = "«" + QUOTES[i] + "»";
    };
    $("#next-quote").onclick = showQuote; showQuote();
  }

  // 5. Форма на странице «О проекте»: проверка полей без отправки
  var contact = $("#contact");
  if (contact) {
    var validateContact = function () {
      var name = $("#c-name"), mail = $("#c-mail"), msg = $("#c-msg"), status = $("#c-status");
      var bad = [];
      [name, mail, msg].forEach(function (el) { el.classList.remove("invalid"); });
      if (name.value.trim().length < 2) bad.push(name);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.value.trim())) bad.push(mail);
      if (msg.value.trim().length < 5) bad.push(msg);
      bad.forEach(function (el) { el.classList.add("invalid"); });
      status.textContent = bad.length ? "Проверьте подсвеченные поля." : "Спасибо, " + name.value.trim() + "! Форма заполнена верно (данные никуда не отправлены).";
      if (!bad.length) contact.reset();
    };
    $("#contact-send").onclick = validateContact;
    contact.onsubmit = function (e) { e.preventDefault(); validateContact(); };
  }
})();
