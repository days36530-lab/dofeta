// Общий код для магазина и редактора: id пользователя в каждом запросе + экран блокировки.
(() => {
  let id = "local";
  try { id = localStorage.getItem("uid") || (localStorage.setItem("uid", (crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join(""))), localStorage.getItem("uid")); } catch (e) {}
  try { document.cookie = "uid=" + id + "; Path=/; Max-Age=31536000; SameSite=Lax"; } catch (e) {}
  const nativeFetch = window.fetch;
  window.fetch = function (u, o = {}) {
    let isAnonymousSurvey = false;
    try {
      const requestUrl = new URL(typeof u === "string" ? u : u instanceof URL ? u.href : u.url, location.href);
      isAnonymousSurvey = requestUrl.origin === location.origin && requestUrl.pathname === "/api/survey";
    } catch (e) {}
    const headers = { ...(o.headers || {}) };
    if (isAnonymousSurvey) {
      for (const key of Object.keys(headers)) if (key.toLowerCase() === "x-user-id") delete headers[key];
    } else {
      headers["X-User-Id"] = id;
    }
    o = { ...o, headers };
    return nativeFetch.call(this, u, o).then(r => {
      if (r.status === 403) r.clone().json().then(j => { if (j && j.banned) blocked(j.reason); }).catch(() => {});
      return r;
    });
  };
  function blocked(reason) {
    document.body.innerHTML = '<div style="font:16px/1.5 sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;text-align:center"><h1>Доступ закрыт</h1><p>Администратор ограничил доступ к сайту.</p><p id="why"></p></div>';
    if (reason) document.getElementById("why").textContent = "Причина: " + reason;
  }
  window.askReport = async (kind, targetId) => {
    const reason = prompt("Что не так с этим объявлением? Опишите кратко:");
    if (reason === null) return;
    try {
      const r = await fetch("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id: targetId, reason }) });
      const j = await r.json().catch(() => ({}));
      alert(r.ok ? "Жалоба отправлена администратору. Спасибо!" : (j.error || "Не удалось отправить жалобу"));
    } catch (e) { alert("Нет связи с сервером"); }
  };
})();
