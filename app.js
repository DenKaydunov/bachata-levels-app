const tg = window.Telegram.WebApp;
tg.ready();
tg.expand();
tg.disableVerticalSwipes?.();
// на некоторых клиентах первый expand() теряется — повторяем, пока окно не раскрыто
[100, 400, 1000].forEach((ms) => setTimeout(() => !tg.isExpanded && tg.expand(), ms));
tg.onEvent("viewportChanged", () => !tg.isExpanded && tg.expand());
// отступ сверху под системную шапку Telegram
const applyInset = () => {
  const top = (tg.safeAreaInset && tg.safeAreaInset.top) || 0;
  document.documentElement.style.setProperty("--tg-safe-top", top + "px");
};
// как в SportBot: на телефоне открываем во весь экран
if (["android", "ios"].includes(tg.platform) && tg.requestFullscreen) { try { tg.requestFullscreen(); } catch (e) {} }
applyInset();
["safeAreaChanged", "fullscreenChanged"].forEach((e) => tg.onEvent(e, applyInset));

const $ = (id) => document.getElementById(id);
let levels = {};
let members = [];
let filter = "all";

// Со статики на GitHub Pages API живёт на другом домене (бот за ngrok)
const API_BASE = location.hostname.endsWith("github.io") ? "https://uncoiled-coherence-florist.ngrok-free.dev" : "";

async function api(path, options = {}) {
  const res = await fetch(API_BASE + path, {
    ...options,
    headers: {
      "Authorization": "tma " + tg.initData,
      "Content-Type": "application/json",
      "ngrok-skip-browser-warning": "1",
    },
  });
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 1200);
}

function esc(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

const hue = (id) => (Math.abs(Number(id)) * 47) % 360;
const initial = (n) => ([...(n || "?").trim()][0] || "?").toUpperCase();
const PALETTE = ["#34d399", "#38bdf8", "#a78bfa", "#ff4d8d", "#ffb020"];
const lvColor = (k) => {
  const i = Object.keys(levels).indexOf(k);
  return i < 0 ? (k === "all" ? "var(--grad)" : "rgba(255,255,255,.18)") : PALETTE[i % PALETTE.length];
};
tg.setHeaderColor?.("#150a24");
tg.setBackgroundColor?.("#150a24");

// без уровня = первая категория (Дебютант)
const levelOf = (m) => (levels[m.level] ? m.level : Object.keys(levels)[0]);

function count(k) {
  if (k === "all") return members.length;
  return members.filter((m) => levelOf(m) === k).length;
}

function renderFilters() {
  const items = [["all", "Все"], ...Object.entries(levels)];
  $("filters").innerHTML = `<div class="chips scroll">${items
    .map(([k, t]) => `<span class="chip ${filter === k ? "active" : ""}" data-k="${esc(k)}">${esc(t.replace(/\s*\([^)]*\)\s*$/, ""))}<b>${count(k)}</b></span>`)
    .join("")}</div>`;
}

function render() {
  const q = $("search").value.trim().toLowerCase();
  const rows = members.filter((m) => {
    if (filter !== "all" && levelOf(m) !== filter) return false;
    return !q || m.name.toLowerCase().includes(q) || (m.username || "").toLowerCase().includes(q);
  });
  if (!rows.length) {
    $("list").innerHTML = `<div class="empty">Никого нет.<br>Участники появляются после первого сообщения в чате.</div>`;
    return;
  }
  const keys = Object.keys(levels);
  $("list").innerHTML = rows.map((m) => {
    const i = Math.max(keys.indexOf(m.level), 0); // без уровня = Дебютант
    return `
    <div class="member compact">
      <div class="avatar" style="background:hsl(${hue(m.id)},55%,50%)">${esc(initial(m.name))}</div>
      <div class="info"><div class="name">${esc(m.name)}</div>
        <small>${esc(lvl(keys[i]))}${m.username ? ` · @${esc(m.username)}` : ""}</small></div>
      <div class="steps">
        <button class="step" data-u="${m.id}" data-d="-1" ${i === 0 ? "disabled" : ""}>▼</button>
        <button class="step" data-u="${m.id}" data-d="1" ${i === keys.length - 1 ? "disabled" : ""}>▲</button>
      </div>
    </div>`;
  }).join("");
}

async function loadMembers() {
  const chatId = $("chat").value;
  if (!chatId) return;
  members = (await api(`/api/members?chat_id=${chatId}`)).members;
  renderFilters();
  render();
}

async function setLevel(userId, delta) {
  const m = members.find((x) => x.id === userId);
  const keys = Object.keys(levels);
  const i = Math.max(keys.indexOf(m.level), 0) + delta;
  if (i < 0 || i >= keys.length) return;
  const next = keys[i];
  await api("/api/level", {
    method: "POST",
    body: JSON.stringify({ chat_id: Number($("chat").value), user_id: userId, level: next }),
  });
  m.level = next;
  tg.HapticFeedback?.impactOccurred("light");
  toast(lvl(next));
  renderFilters();
  render();
}

$("list").addEventListener("click", (e) => {
  const el = e.target.closest("[data-d]");
  if (el && !el.disabled) setLevel(Number(el.dataset.u), Number(el.dataset.d)).catch(() => toast("Ошибка"));
});
$("filters").addEventListener("click", (e) => {
  const el = e.target.closest(".chip");
  if (!el) return;
  filter = el.dataset.k;
  renderFilters();
  render();
});
$("search").addEventListener("input", render);
$("chat").addEventListener("change", () => loadMembers().catch(() => toast("Ошибка")));

const lvl = (k) => ((k && levels[k]) || levels.newcomer || "Дебютант").replace(/\s*\([^)]*\)\s*$/, "");

let meData = null;

async function loadBeatTop() {
  const box = $("beat-top");
  try {
    const d = await api("/api/rhythm/top");
    let mode = "top";
    const draw = () => {
    const rows = d[mode];
    box.innerHTML = `<div class="chips" style="display:flex;gap:8px;margin-bottom:6px"><span class="chip ${mode === "top" ? "active" : ""}" data-m="top">Рекорд</span><span class="chip ${mode === "total" ? "active" : ""}" data-m="total">Всего очков</span></div>` +
      `<div>` + (rows.length ? rows.map((r, i) => `
      <div class="row"><div class="who"><span style="width:26px;flex:none;text-align:center">${["🥇", "🥈", "🥉"][i] || i + 1}</span>
        <div class="avatar sm" style="background:hsl(${hue(r.id)},45%,45%)">${esc(initial(r.name))}</div>
        <span class="nm" ${r.id === d.me ? 'style="color:var(--accent)"' : ""}>${esc(r.name)}</span></div>
        <span style="text-align:right;flex:none">${mode === "total" ? `<small class="muted">попыток ${esc(r.games)}</small> · ` : ""}<b>${esc(r.score)}</b></span></div>`).join("") : `<div class="muted">Пока никто не прошёл тест. Будьте первым!</div>`) + `</div>`;
    box.querySelectorAll(".chip").forEach((c) => (c.onclick = () => { mode = c.dataset.m; draw(); }));
    };
    draw();
  } catch (e) { box.innerHTML = `<div class="muted">Не удалось загрузить</div>`; }
}

function renderBeat() {
  const b = meData && meData.beat;
  $("beat").innerHTML = `
    <a class="card beat-link" href="trainer.html?from=app">
      <div class="beat-ico">🎼</div>
      <div><b>Музыкальный тренажёр</b><br><small>Слушай песни со счётом, квадратом и структурой</small></div>
    </a>
    <a class="card beat-link" href="rhythm.html?from=app">
      <div class="beat-ico">🎯</div>
      <div><b>Тест на ритм</b><br><small>Попади в ритм и набери максимум очков</small></div>
    </a>
    <div class="card"><h3>Мои результаты</h3>${b && b.attempts ? `
      <div class="row"><div>Рекорд</div><span class="badge">${esc(b.best)}</span></div>
      <div class="row"><div>Место в лидерборде</div><b>${b.place ? "#" + esc(b.place) : "–"}</b></div>
      <div class="row"><div>Всего очков</div><b>${esc(b.total)}</b></div>
      <div class="row"><div>Попыток</div><b>${esc(b.attempts)}</b></div>
      <div class="row"><div>Последние</div><span class="muted">${b.recent.map((x) => esc(x)).join(" · ")}</span></div>`
      : `<div class="muted">Результатов пока нет. Пройдите тест на ритм — очки попадут в лидерборд сами.</div>`}</div>
    <div class="card"><h3>🏆 Лидерборд</h3><div id="beat-top"><div class="muted">Загрузка…</div></div></div>
    <div class="card"><h3>🎶 Заказать песню</h3>
      <div class="muted" style="margin-bottom:8px">Напишите исполнителя и название — мы разберём её и добавим в тренажёр.</div>
      <input id="songreq" maxlength="300" placeholder="Например: Romeo Santos — Propuesta Indecente" style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);margin-bottom:8px">
      <button class="btn" id="songsend">Отправить заявку</button></div>`;
  loadBeatTop();
  $("songsend").onclick = async () => {
    const text = $("songreq").value.trim();
    if (text.length < 2) return toast("Введите название песни");
    try {
      await api("/api/song_request", { method: "POST", body: JSON.stringify({ text }) });
      $("songreq").value = "";
      toast("Заявка отправлена 🎶");
    } catch (e) { toast("Не удалось отправить, попробуйте позже"); }
  };
}

function renderProfile(me) {
  meData = me;
  const u = me.user;
  const none = `<div class="muted">Пока ничего нет</div>`;
  const tgUser = tg.initDataUnsafe && tg.initDataUnsafe.user;
  const photo = tgUser && tgUser.id === u.id ? tgUser.photo_url : "";
  $("profile").innerHTML = `
    <div class="card hero">
      <div class="avatar" style="background:hsl(${hue(u.id)},55%,50%)">${esc(initial(u.name))}${photo ? `<img src="${esc(photo)}" alt="" onerror="this.remove();loadAvatar()">` : ""}</div>
      <div><div class="name">${esc(u.name || "Без имени")}</div>
      <small>${u.username ? "@" + esc(u.username) : "ID " + u.id}</small>
      ${me.teaching && me.teaching.length ? `<div class="hero-badge"><span class="badge" title="${esc(me.teaching.join(", "))}">👨‍🏫 Преподаватель</span></div>` : ""}</div>
    </div>
    <div class="card"><h3>Мои уровни</h3>${me.chats.map((c) => `
      <div class="row"><div>${esc(c.title)}${c.level && c.since ? `<br><small>с ${esc(c.since)}</small>` : ""}</div>
      <span class="badge ${c.level ? "" : "none"}" style="--c:${lvColor(c.level)}">${esc(lvl(c.level))}</span></div>`).join("") ||
      `<div class="muted">Бот пока не видел вас в чатах. Напишите что-нибудь в чате.</div>`}</div>
    ${me.hw && me.hw.length ? `<div class="card"><h3>Домашка</h3>${me.hw.map((h) => `
      <div class="row"><div>${esc(h.chat)}<br><small>выполнено ${h.done} из ${h.total} · баллы: ${h.points}</small></div>
      <span class="badge ${h.done === h.total ? "" : "none"}">${Math.round((h.done / h.total) * 100)}%</span></div>
      <div class="progress"><div style="width:${Math.round((h.done / h.total) * 100)}%"></div></div>`).join("")}</div>` : ""}
    <div class="card"><h3>Музыкальность</h3>${me.beat && me.beat.attempts ? `
      <div class="row"><div>Рекорд</div><span class="badge">${esc(me.beat.best)}</span></div>
      <div class="row"><div>Место в лидерборде</div><b>${me.beat.place ? "#" + esc(me.beat.place) : "–"}</b></div>
      <div class="row"><div>Всего очков</div><b>${esc(me.beat.total)}</b></div>
      <div class="row"><div>Попыток</div><b>${esc(me.beat.attempts)}</b></div>
      <div class="row"><div>Последние</div><span class="muted">${me.beat.recent.map((x) => esc(x)).join(" · ")}</span></div>`
      : `<div class="muted">Результатов пока нет. Пройдите тест в боте: кнопка «🎵 Тренажер».</div>`}</div>
    ${me.exams && me.exams.length ? `<div class="card"><h3>Экзамен</h3>${me.exams.map((e) => `
      <div class="row"><div>${esc(e.date.split("-").reverse().join("."))} · билет №${esc(e.ticket)}</div>
      <span class="badge ${e.passed ? "" : "none"}">${e.passed ? "✅ Сдал" : "🔁 Пересдача"}</span></div>`).join("")}</div>` : ""}
    <div class="card"><h3>Заметки преподавателя</h3>${me.notes.map((n) => `
      <div class="note"><small>${esc(n.date)} · ${esc(n.chat)}</small><br>${esc(n.text)}</div>`).join("") || none}</div>
    <div class="card"><h3>История</h3>${me.history.map((h) => `
      <div class="row"><div><small>${esc(h.date)} · ${esc(h.chat)}</small><br>${esc(lvl(h.old))} → ${esc(lvl(h.new))}</div></div>`).join("") || none}</div>
`;
  myChats = me.chats;
  if (!photo) loadAvatar();
}

let myChats = [];

function renderDancers() {
  const box = $("dancers");
  if (!myChats.length) {
    box.innerHTML = `<div class="card muted">Бот пока не видел вас в чатах. Напишите что-нибудь в чате.</div>`;
    return;
  }
  box.innerHTML = `<div class="card">
    <h3>Наши танцоры</h3>
    ${myChats.length > 1 ? `<select id="top-chat">${myChats.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("")}</select>` : ""}
    <div id="top-body"></div>
  </div>`;
  const sel = $("top-chat");
  if (sel) sel.addEventListener("change", () => loadTop(sel.value));
  loadTop(myChats[0].id);
}

async function loadTop(chatId) {
  try {
    const d = await api(`/api/top?chat_id=${chatId}`);
    const keys = Object.keys(d.groups).reverse();
    let cur = d.mine || keys.find((k) => d.groups[k].length) || keys[0];
    const draw = () => {
      $("top-body").innerHTML = `
        <div class="chips cats">${keys.map((k) => `<span class="chip ${k === cur ? "active" : ""}" data-k="${esc(k)}">${esc(lvl(k))}<b>${d.groups[k].length}</b></span>`).join("")}</div>
        ${d.groups[cur].map((m) => `
          <div class="row"><div class="who"><div class="avatar sm" style="background:hsl(${hue(m.id)},45%,45%)">${esc(initial(m.name))}</div><span class="nm">${esc(m.name)}</span></div></div>`).join("") ||
          `<div class="muted">В этой категории пока никого нет</div>`}`;
      $("top-body").querySelectorAll(".chip").forEach((c) => (c.onclick = () => { cur = c.dataset.k; draw(); }));
    };
    draw();
  } catch (e) {
    $("top-body").innerHTML = `<div class="muted">Не удалось загрузить</div>`;
  }
}

function showTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  $("profile").hidden = name !== "profile";
  $("admin").hidden = !(name === "dancers" && isAdminUser);
  $("prep").hidden = name !== "prep";
  $("hw").hidden = name !== "hw";
  $("beat").hidden = name !== "beat";
  if (name === "beat") renderBeat();
  if (name === "hw") renderHw();
  $("dancers").hidden = !(name === "dancers" && !isAdminUser);
  if (name === "dancers" && !isAdminUser) renderDancers();
  if (name === "prep") renderPrep();
}

let isAdminUser = false;
let prepView = "menu";
let prepTicket = null;
let prepData = null;

async function renderPrep() {
  const box = $("prep");
  if (prepView === "list") {
    if (!prepData) prepData = await api("/api/prep");
    const { elements, admin } = prepData;
    const done = new Set(prepData.done);
    box.innerHTML = `<div class="card"><h3>Элементы для экзамена</h3>
      <div class="progress"><div style="width:${Math.round((done.size / elements.length) * 100)}%"></div></div>
      <div class="muted">Изучено ${done.size} из ${elements.length}${admin ? " · отметьте пройденные элементы" : ""}</div>
      <div class="elist">${elements.map((e, i) => `
        <div class="el ${done.has(i) ? "done" : ""}" data-i="${i}">
          <span class="mark">${done.has(i) ? "✓" : ""}</span><span class="t"><b>${i + 1}.</b> ${esc(e)}</span></div>`).join("")}</div></div>
      ${admin ? `<button class="btn danger" id="prep-reset">Новая группа: сбросить прогресс</button>` : ""}
      <button class="btn ghost" id="prep-back">◀️ Назад</button>`;
    if (admin) {
      box.querySelectorAll(".el").forEach((el) => (el.onclick = async () => {
        const i = Number(el.dataset.i);
        const next = !done.has(i);
        try {
          await api("/api/progress", { method: "POST", body: JSON.stringify({ index: i, done: next }) });
          prepData.done = next ? [...prepData.done, i] : prepData.done.filter((x) => x !== i);
          tg.HapticFeedback?.impactOccurred("light");
          renderPrep();
        } catch (e) { toast("Ошибка"); }
      }));
      $("prep-reset").onclick = () => {
        if (!confirm("Сбросить весь прогресс для новой группы?")) return;
        api("/api/progress/reset", { method: "POST", body: "{}" })
          .then(() => { prepData.done = []; renderPrep(); toast("Прогресс сброшен"); })
          .catch(() => toast("Ошибка"));
      };
    }
  } else if (prepView === "ticket") {
    box.innerHTML = `<div class="card"><h3>Билет №${esc(prepTicket.ticket)}</h3>
      <ol class="elements">${prepTicket.items.map((e) => `<li>${esc(e)}</li>`).join("")}</ol>
      <p class="muted">Подготовьте из них связку в паре, в том же порядке, как в билете, и, когда будете готовы, сообщите преподавателю. Он проверит: одобрит или отправит на пересдачу.</p></div>
      <button class="btn ghost" id="prep-back">◀️ Назад</button>`;
  } else {
    if (!prepData) { try { prepData = await api("/api/prep"); } catch (e) {} }
    const total = prepData ? prepData.elements.length : 0;
    const learned = prepData ? new Set(prepData.done).size : 0;
    const progress = total ? `<div class="card" id="prep-progress" style="cursor:pointer"><h3>Прогресс группы</h3>
      <div class="progress"><div style="width:${Math.round((learned / total) * 100)}%"></div></div>
      <div class="muted">Изучено ${learned} из ${total}</div></div>` : "";
    box.innerHTML = `${progress}${isAdminUser ? `<div id="exam"></div>` : ""}<div class="card"><h3>Подготовка к экзамену</h3>
      <ol class="muted steps-list">
        <li>Вытяните случайный билет: пять элементов образуют связку.</li>
        <li>Подготовьте связку из этих элементов в паре, строго в том же порядке, как они указаны в билете.</li>
        <li>Когда готовы, сообщите преподавателю.</li>
        <li>Преподаватель одобрит или отправит на пересдачу.</li>
      </ol></div>
      <button class="btn" id="prep-draw">🎫 Тянуть билет</button>
      <button class="btn ghost" id="prep-list">📋 Список элементов</button>`;
  }
  if (prepView === "menu" && isAdminUser) loadExam(examDay);
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on("prep-progress", () => { prepView = "list"; renderPrep().catch(() => toast("Ошибка")); });
  on("prep-back", () => { prepView = "menu"; renderPrep(); });
  on("prep-list", () => { prepData = null; prepView = "list"; renderPrep().catch(() => toast("Ошибка")); });
  on("prep-draw", async () => {
    try {
      prepTicket = await api("/api/draw", { method: "POST", body: "{}" });
      prepView = "ticket";
      tg.HapticFeedback?.impactOccurred("medium");
      renderPrep();
    } catch (e) { toast("Ошибка"); }
  });
}

let examDay = "";
const fmtDay = (d) => d.split("-").reverse().join(".");

async function loadExam(day) {
  const box = $("exam");
  try {
    const data = await api("/api/exam" + (day ? `?day=${day}` : ""));
    examDay = data.day;
    const days = [...new Set([data.day, ...data.days])].sort().reverse();
    box.innerHTML = `
      <div class="card">
        <h3>Экзамен</h3>
        <div class="chips"><input type="date" id="exam-date" value="${esc(data.day)}">${days.filter((d) => d !== data.day).slice(0, 6).map((d) => `<span class="chip" data-day="${esc(d)}">${esc(fmtDay(d).slice(0, 5))}</span>`).join("")}</div>
      </div>
      ${data.draws.map((d) => `
        <div class="card ticket" data-id="${esc(d.id)}">
          <div class="row"><div class="who"><div class="avatar" style="background:hsl(${hue(d.id)},55%,50%)">${esc(initial(d.name))}</div><span class="nm">${esc(d.name)}</span></div>
            <span class="badge">${d.passed === true ? "✅ " : d.passed === false ? "🔁 " : ""}№${esc(d.ticket)}</span></div>
          <ol class="elements" hidden>${d.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ol>
          <div class="verdict" hidden><button class="btn" data-v="1">✅ Сдал</button><button class="btn ghost" data-v="0">🔁 Пересдача</button></div>
        </div>`).join("") || `<div class="card muted">В этот день билеты ещё никто не тянул.</div>`}`;
    $("exam-date").onchange = (e) => e.target.value && loadExam(e.target.value);
    box.querySelectorAll(".chip").forEach((c) => (c.onclick = () => loadExam(c.dataset.day)));
    box.querySelectorAll(".ticket").forEach((c) => (c.onclick = async (e) => {
      const v = e.target.closest("[data-v]");
      if (v) {
        try {
          await api("/api/exam/result", { method: "POST", body: JSON.stringify({ day: data.day, user_id: Number(c.dataset.id), passed: v.dataset.v === "1" }) });
          tg.HapticFeedback?.impactOccurred("medium");
          toast(v.dataset.v === "1" ? "Сдал" : "Пересдача");
          loadExam(data.day);
        } catch (err) { toast("Ошибка"); }
        return;
      }
      const ol = c.querySelector(".elements");
      ol.hidden = !ol.hidden;
      c.querySelector(".verdict").hidden = ol.hidden;
      c.classList.toggle("open", !ol.hidden);
    }));
  } catch (e) {
    box.innerHTML = `<div class="empty">Не удалось загрузить</div>`;
  }
}
// ---------- домашние задания ----------
let hwChats = null;
let hwChat = null;
let hwView = "list"; // list | do | edit | manage
let hwCur = null;
let hwData = null;
let hwManage = null;
let hwDraft = null;

const HW_ICON = { locked: "🔒", open: "▫️", tried: "▫️", done: "✅", graded: "🌟" };
const linkify = (t) => esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, "<br>");

async function renderHw() {
  const box = $("hw");
  try {
    if (!hwChats) {
      hwChats = (await api("/api/hw/chats")).chats;
      hwChat = hwChats[0]?.id ?? null;
    }
    if (!hwChats.length) {
      box.innerHTML = `<div class="card muted">Заданий пока нет. Напишите что-нибудь в чате группы.</div>`;
      return;
    }
    const chat = hwChats.find((c) => c.id === hwChat);
    const sel = hwChats.length > 1
      ? `<select id="hw-chat">${hwChats.map((c) => `<option value="${c.id}" ${c.id === hwChat ? "selected" : ""}>${esc(c.title)}</option>`).join("")}</select>` : "";
    if (hwView === "manage" || hwView === "edit") {
      if (!hwManage) hwManage = await api(`/api/hw/manage?chat_id=${hwChat}`);
      return hwView === "edit" ? renderHwEdit(box) : renderHwManage(box, sel);
    }
    if (!hwData) hwData = await api(`/api/hw?chat_id=${hwChat}`);
    if (hwView === "do") return renderHwDo(box);
    const d = hwData;
    const done = d.items.filter((i) => i.status === "done" || i.status === "graded").length;
    const pct = d.items.length ? Math.round((done / d.items.length) * 100) : 0;
    const days = d.days;
    box.innerHTML = `${sel}
      ${chat.teacher ? `<button class="btn" id="hw-manage">👨‍🏫 Управление заданиями</button>` : ""}
      <div class="card"><h3>Мой прогресс</h3>
        <div class="progress"><div style="width:${pct}%"></div></div>
        <div class="muted">Выполнено ${done} из ${d.items.length} · баллы: <b>${d.points}</b></div></div>
      ${d.items.map((i) => `
        <div class="card hw-item ${i.status}" data-id="${i.id}">
          <div class="row"><div><b>${i.n}. ${esc(i.title)}</b><br><small>${i.kind === "video" ? "🎥 видео" : "📝 тест"} · ${i.points} б.${
            i.status === "locked" ? (i.reason === "level" ? ` · нужен уровень «${esc(lvl(i.min_level))}»` : " · сначала сделайте предыдущее") : ""}</small></div>
            <span>${HW_ICON[i.status] || ""}</span></div>
          ${i.grade_text ? `<div class="note"><small>Оценка преподавателя</small><br>${esc(i.grade_text)}</div>` : i.grade_voice ? `<div class="note"><small>Преподаватель оценил голосовым — оно в чате с ботом</small></div>` : ""}
        </div>`).join("") || `<div class="card muted">Преподаватель пока не выдал заданий.</div>`}
      <div class="card"><h3>Лидеры по баллам</h3>${d.top.map((r, n) => `<div class="row"><div>${n + 1}. ${esc(r.name)}</div><b>${r.points}</b></div>`).join("") || `<div class="muted">Пока никого</div>`}</div>
      <div class="card"><h3>Напоминания о домашке</h3>
        <div class="chips cats" id="hw-rem-days">${days.map((n, i) => `<span class="chip ${(d.reminder?.weekdays || []).includes(i) ? "active" : ""}" data-d="${i}">${["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"][i]}</span>`).join("")}<span class="chip" id="hw-rem-all">Каждый день</span></div>
        <select id="hw-rem-hour">${[...Array(24).keys()].map((h) => `<option value="${h}" ${(d.reminder?.hour ?? 18) === h ? "selected" : ""}>${String(h).padStart(2, "0")}:00 (МСК)</option>`).join("")}</select>
        <button class="btn ghost" id="hw-rem-save">Сохранить</button></div>`;
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    const cs = $("hw-chat");
    if (cs) cs.onchange = () => { hwChat = Number(cs.value); hwData = null; hwManage = null; renderHw(); };
    on("hw-manage", () => { hwView = "manage"; renderHw(); });
    const remChips = [...document.querySelectorAll("#hw-rem-days .chip[data-d]")];
    remChips.forEach((c) => (c.onclick = () => c.classList.toggle("active")));
    on("hw-rem-all", () => {
      const all = remChips.every((c) => c.classList.contains("active"));
      remChips.forEach((c) => c.classList.toggle("active", !all));
    });
    on("hw-rem-save", async () => {
      const picked = [...document.querySelectorAll("#hw-rem-days .chip.active[data-d]")].map((c) => Number(c.dataset.d));
      await api("/api/hw/reminder", { method: "POST", body: JSON.stringify({ weekdays: picked, hour: Number($("hw-rem-hour").value) }) });
      hwData = null;
      toast("Сохранено");
    });
    box.querySelectorAll(".hw-item").forEach((el) => (el.onclick = () => {
      const it = d.items.find((x) => x.id === Number(el.dataset.id));
      if (it.status === "locked") return toast(it.reason === "level" ? "Не хватает уровня" : "Сначала предыдущее ДЗ");
      hwCur = it;
      hwView = "do";
      renderHw();
    }));
  } catch (e) {
    box.innerHTML = `<div class="empty">Не удалось загрузить</div>`;
  }
}

function renderHwDo(box) {
  const it = hwCur;
  const open = it.status === "open" || it.status === "tried";
  let html = `<div class="card"><h3>${it.n}. ${esc(it.title)}</h3><div class="hw-body">${linkify(it.body || "")}</div></div>`;
  if (it.status === "done" || it.status === "graded") {
    html += `<div class="card"><b>✅ Выполнено</b></div>`;
  } else if (it.kind === "video") {
    html += `<button class="btn" id="hw-video">🎥 Отправить видео в бот</button>
      <div class="muted">Откроется чат с ботом: пришлите видео, и задание засчитается.</div>`;
  } else if (open) {
    html += (it.questions || []).map((q, qi) => `
      <div class="card"><b>${qi + 1}. ${esc(q.q)}</b>${q.options.map((o, oi) => `
        <label class="opt"><input type="radio" name="q${qi}" value="${oi}"> ${esc(o)}</label>`).join("")}</div>`).join("") +
      `<button class="btn" id="hw-send">Проверить</button><div id="hw-res"></div>`;
  }
  box.innerHTML = html + `<button class="btn ghost" id="hw-back">◀️ Назад</button>`;
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on("hw-back", () => { hwView = "list"; hwData = null; renderHw(); });
  on("hw-video", async () => {
    try {
      await api("/api/hw/video", { method: "POST", body: JSON.stringify({ hw_id: it.id }) });
      tg.openTelegramLink ? tg.close() : toast("Откройте чат с ботом");
    } catch (e) { toast("Ошибка"); }
  });
  on("hw-send", async () => {
    const qs = it.questions || [];
    const answers = qs.map((_, qi) => {
      const c = box.querySelector(`input[name="q${qi}"]:checked`);
      return c ? Number(c.value) : -1;
    });
    if (answers.includes(-1)) return toast("Ответьте на все вопросы");
    try {
      const r = await api("/api/hw/quiz", { method: "POST", body: JSON.stringify({ hw_id: it.id, answers }) });
      tg.HapticFeedback?.notificationOccurred?.(r.passed ? "success" : "error");
      if (r.passed) {
        $("hw-res").innerHTML = `<div class="card"><b>🎉 Верно! +${r.points} баллов</b></div>`;
        $("hw-send").hidden = true;
        hwData = null;
      } else {
        box.querySelectorAll(".card").forEach((c, ci) => c.classList.toggle("wrong", r.wrong.includes(ci - 1)));
        $("hw-res").innerHTML = `<div class="card muted">Ошибки в вопросах: ${r.wrong.map((x) => x + 1).join(", ")}. Попробуйте ещё раз.</div>`;
      }
    } catch (e) { toast("Ошибка"); }
  });
}

function renderHwManage(box, sel) {
  const m = hwManage;
  const cols = m.homeworks.filter((h) => h.published);
  box.innerHTML = `${sel}
    <button class="btn" id="hw-new">➕ Новое задание</button>
    <button class="btn ghost" id="hw-import">📥 Импорт из текста (#HOMEWORK N)</button>
    <div class="card"><h3>Задания</h3>${m.homeworks.map((h, i) => `
      <div class="row"><div><b>${h.n}. ${esc(h.title)}</b><br><small>${h.kind === "video" ? "🎥 видео" : "📝 тест"} · ${h.points} б. · ${h.published ? "опубликовано" : "черновик"}</small></div>
        <div class="steps"><button class="step" data-mv="${h.id}" data-d="-1" ${i === 0 ? "disabled" : ""}>▲</button>
        <button class="step" data-mv="${h.id}" data-d="1" ${i === m.homeworks.length - 1 ? "disabled" : ""}>▼</button>
        <button class="step" data-edit="${h.id}">✏️</button></div></div>`).join("") || `<div class="muted">Заданий нет</div>`}</div>
    <div class="card"><h3>Кто сделал</h3>${cols.length ? m.students.map((s) => {
      const done = cols.filter((h) => ["done", "graded"].includes(s.cells[h.id])).length;
      return `<div class="row"><div class="nm">${esc(s.name)}</div><span class="badge ${done === cols.length ? "" : "none"}">${done}/${cols.length}</span></div>
        <div class="cells">${cols.map((h) => `<span title="${esc(h.title)}">${h.n}${s.cells[h.id] === "graded" ? "🌟" : s.cells[h.id] === "done" ? "✅" : "▫️"}</span>`).join(" ")}</div>`;
    }).join("") : `<div class="muted">Опубликуйте задания</div>`}</div>
    <button class="btn ghost" id="hw-back">◀️ Назад</button>`;
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  const cs = $("hw-chat");
  if (cs) cs.onchange = () => { hwChat = Number(cs.value); hwData = null; hwManage = null; renderHw(); };
  on("hw-back", () => { hwView = "list"; hwData = null; hwManage = null; renderHw(); });
  on("hw-new", () => { hwDraft = { title: "", body: "", kind: "quiz", quiz: [{ q: "", options: ["", ""], correct: 0 }], points: 1, min_level: "", published: true }; hwView = "edit"; renderHw(); });
  on("hw-import", async () => {
    const text = prompt("Вставьте текст в формате «#HOMEWORK 1 ...»");
    if (!text) return;
    const r = await api("/api/hw/import", { method: "POST", body: JSON.stringify({ chat_id: hwChat, text }) });
    toast(`Импортировано: ${r.count} (черновики)`);
    hwManage = null;
    renderHw();
  });
  box.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => {
    hwDraft = JSON.parse(JSON.stringify(m.homeworks.find((h) => h.id === Number(b.dataset.edit))));
    if (!hwDraft.quiz.length) hwDraft.quiz = [{ q: "", options: ["", ""], correct: 0 }];
    hwView = "edit";
    renderHw();
  }));
  box.querySelectorAll("[data-mv]").forEach((b) => (b.onclick = async () => {
    await api("/api/hw/move", { method: "POST", body: JSON.stringify({ chat_id: hwChat, id: Number(b.dataset.mv), delta: Number(b.dataset.d) }) });
    hwManage = null;
    renderHw();
  }));
}

function renderHwEdit(box) {
  const d = hwDraft;
  const levelOpts = [`<option value="">Любой уровень</option>`, ...Object.entries(levels).map(([k, t]) => `<option value="${esc(k)}" ${d.min_level === k ? "selected" : ""}>${esc(t.replace(/\s*\([^)]*\)\s*$/, ""))}</option>`)].join("");
  box.innerHTML = `<div class="card"><h3>${d.id ? "Редактирование" : "Новое задание"}</h3>
    <input id="e-title" placeholder="Название" value="${esc(d.title)}">
    <textarea id="e-body" rows="6" placeholder="Описание, ссылки на видео">${esc(d.body)}</textarea>
    <select id="e-kind"><option value="quiz" ${d.kind === "quiz" ? "selected" : ""}>📝 Тест с вариантами ответов</option><option value="video" ${d.kind === "video" ? "selected" : ""}>🎥 Видео от ученика</option></select>
    <input id="e-points" type="number" min="0" placeholder="Баллы" value="${esc(d.points)}">
    <select id="e-level">${levelOpts}</select>
    <label class="opt"><input type="checkbox" id="e-pub" ${d.published ? "checked" : ""}> Опубликовано (видно ученикам)</label></div>
    <div id="e-quiz">${d.kind === "quiz" ? d.quiz.map((q, qi) => `
      <div class="card" data-qi="${qi}"><input class="e-q" placeholder="Вопрос" value="${esc(q.q)}">
        ${q.options.map((o, oi) => `<div class="row"><label class="opt"><input type="radio" name="c${qi}" value="${oi}" ${q.correct === oi ? "checked" : ""}></label>
          <input class="e-o" data-oi="${oi}" placeholder="Вариант ${oi + 1}" value="${esc(o)}"></div>`).join("")}
        <button class="btn ghost" data-addopt="${qi}">+ вариант</button>
        <small class="muted">Точка слева — верный ответ</small></div>`).join("") + `<button class="btn ghost" id="e-addq">➕ Вопрос</button>` : ""}</div>
    <button class="btn" id="e-save">Сохранить</button>
    ${d.id ? `<button class="btn danger" id="e-del">Удалить</button>` : ""}
    <button class="btn ghost" id="e-back">◀️ Назад</button>`;
  const sync = () => {
    d.title = $("e-title").value; d.body = $("e-body").value; d.kind = $("e-kind").value;
    d.points = Number($("e-points").value) || 0; d.min_level = $("e-level").value; d.published = $("e-pub").checked;
    box.querySelectorAll("#e-quiz [data-qi]").forEach((c) => {
      const q = d.quiz[Number(c.dataset.qi)];
      q.q = c.querySelector(".e-q").value;
      c.querySelectorAll(".e-o").forEach((o) => (q.options[Number(o.dataset.oi)] = o.value));
      const ch = c.querySelector("input[type=radio]:checked");
      q.correct = ch ? Number(ch.value) : 0;
    });
  };
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  $("e-kind").onchange = () => { sync(); renderHwEdit(box); };
  on("e-addq", () => { sync(); d.quiz.push({ q: "", options: ["", ""], correct: 0 }); renderHwEdit(box); });
  box.querySelectorAll("[data-addopt]").forEach((b) => (b.onclick = () => { sync(); const q = d.quiz[Number(b.dataset.addopt)]; if (q.options.length < 6) q.options.push(""); renderHwEdit(box); }));
  on("e-back", () => { hwView = "manage"; renderHw(); });
  on("e-save", async () => {
    sync();
    try {
      await api("/api/hw/save", { method: "POST", body: JSON.stringify({ ...d, chat_id: hwChat }) });
      toast("Сохранено");
      hwManage = null; hwData = null; hwView = "manage";
      renderHw();
    } catch (e) { toast("Проверьте: название и тест (2+ варианта)"); }
  });
  on("e-del", async () => {
    if (!confirm("Удалить задание и результаты учеников?")) return;
    await api("/api/hw/delete", { method: "POST", body: JSON.stringify({ chat_id: hwChat, id: d.id }) });
    hwManage = null; hwData = null; hwView = "manage";
    renderHw();
  });
}

$("tabs").addEventListener("click", (e) => {
  const el = e.target.closest("[data-tab]");
  if (el) showTab(el.dataset.tab);
});

(async () => {
  try {
    const [me, data] = await Promise.all([api("/api/me"), api("/api/chats")]);
    levels = me.levels;
    renderProfile(me);
    const openTab = () => {
      let want = new URLSearchParams(location.search).get("tab");
      if (want === "exam") want = "prep";
      if (want === "admin") want = "dancers";
      if (want === "homework") want = "hw";
      const el = want && document.querySelector(`.tab[data-tab="${want}"]`);
      if (el && !el.hidden) showTab(want);
    };
    if (!data.chats.length) return openTab(); // не админ: только профиль, танцоры и подготовка
    isAdminUser = true;
    document.querySelectorAll(".admin-only").forEach((t) => (t.hidden = false));
    openTab();
    $("chat").innerHTML = data.chats.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("");
    renderFilters();
    await loadMembers();
  } catch (e) {
    $("profile").innerHTML = `<div class="empty">Откройте приложение из бота.</div>`;
  }
})();
