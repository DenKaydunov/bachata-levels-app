const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
let TRACK_PARAM = Q.get("track"); // без параметра песни выбираются случайно
const SHIFT = parseInt(Q.get("shift") || "0", 10); // сдвиг «1» в битах, если догадка неверна
// ?dev=1&track=<id>: режим разработчика — только эта песня, промахи не завершают игру, результат не пишется; &level=N — начать с уровня N
const DEV = Q.get("dev") === "1";
const MAX_MISSES = 5;
const MISS_PENALTY = 3;
const REWARD_MAX = 10;
const REWARD_MIN = 1;
const DECAY_PER_SEC = 0.5; // чем дольше думаем, тем меньше награда
const SPEED_UP = 1.15;
// как в Agua: одиночные счета → быстрее → новая песня → наборы счетов; batch = 7 случайных счетов подряд
const PLAN = [
  { batch: 4, group: 0, speed: 0.85, label: "Разминка: темп помедленнее" },
  { k: 1, perm: 8, speed: 1, label: "Поймай ритм и начнём!" },
  { batch: 8 },
  { k: 1, group: 1, speed: 1, label: "Пора сменить пластинку!" },
  { batch: 7 },
  { batch: 8 },
  { need: [1, 5], group: 2, speed: 1, label: "Следующий трек!" },
  { need: [4, 8] },
  { need: [7, 8] },
  { need: [2, 4, 6, 8], label: "Чётные счета: 2 4 6 8" },
  { need: [1, 3, 5, 7] },
  { need: [1, 2, 3, 5, 6, 7] },
  { need: [1, 2, 3, 4, 5, 6, 7, 8], label: "Все 8 счетов!" },
  { k: 2 }, { k: 3 }, { k: 3 }, { k: 4 }, { k: 4 }, { k: 6 },
  { need: [1], mark: "sq", label: "«1» только в начале квадрата" }, { need: [1], mark: "sq" }, { need: [1], mark: "sq" }, { need: [1], mark: "sq" },
  { k: 2, speed: SPEED_UP, label: "Темп выше!" }, { k: 2 }, { k: 2 }, { k: 4 }, { k: 4 },
  { need: [1], mark: "br", group: 3, speed: SPEED_UP, label: "Финальная песня! Лови мост" }, { need: [1], mark: "br" }, { need: [1], mark: "br" },
  { k: 2 }, { k: 3 }, { k: 4 }, { k: 4 }, { k: 5 }, { k: 5 },
  { k: 4, speed: 1.25, label: "Темп выше!" }, { k: 5 }, { k: 5 }, { k: 6 }, { k: 6 }, { k: 7 },
  { k: 2, speed: 1.5, label: "Максимальный темп!" }, { k: 3 }, { k: 4 }, { k: 5 },
];
let LEVELS = [];
let trackIds = []; // песни по группам (меняются в ходе игры)

const ALL = [1, 2, 3, 4, 5, 6, 7, 8];
const sample = (arr, k) => { const a = [...arr]; const r = []; while (r.length < k) r.push(a.splice(Math.floor(Math.random() * a.length), 1)[0]); return r.sort((x, y) => x - y); };

// числа каждый раз случайные: perm — первые N одиночных счетов в случайном порядке, k — размер случайного набора
function buildLevels() {
  const out = [];
  let prev = 0;
  PLAN.forEach((l) => {
    if (l.batch) {
      const pool = ALL.filter((c) => c !== prev);
      for (let i = 0; i < l.batch; i++) {
        const c = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        out.push(i === 0 ? { ...l, batch: 0, need: [c] } : { need: [c] });
        if (!pool.length) pool.push(...ALL.filter((x) => x !== c));
        prev = c;
      }
    } else if (l.perm) {
      const order = sample(ALL, 8).sort(() => Math.random() - 0.5);
      order.forEach((c, i) => out.push(i === 0 ? { ...l, need: [c] } : { need: [c] }));
      prev = order[order.length - 1];
    } else if (l.k) {
      let need;
      do { need = sample(ALL, l.k); } while (l.k === 1 && need[0] === prev);
      out.push({ ...l, need });
      prev = need[need.length - 1];
    } else { out.push(l); prev = l.need[l.need.length - 1]; }
  });
  return out;
}

let allTracks = [];
let bridgeTracks = []; // песни, где есть мосты
let grid = null; // { step, first, duration }
let audio = null;
let lastAudioTime = 0;
let playing = false;

let curTrack = null;
let lvl, misses, score, win, levelStart, levelMisses, got, cycle;

let rate = 1;
const calib = () => 0;
// audio.currentTime обновляется рывками (десятки мс), поэтому между обновлениями досчитываем время сами
let lastCT = -1, lastPerf = 0;
const songTime = () => {
  const now = performance.now(), ct = audio.currentTime;
  if (ct !== lastCT) { lastCT = ct; lastPerf = now; }
  if (audio.paused || audio.seeking || audio.readyState < 3) return ct;
  return ct + Math.min(0.05, (now - lastPerf) / 1000) * rate;
};
// для каждой «1»: sq — начало квадрата (каждые 4 восьмёрки), br — начало моста
function structFlags(info) {
  const ones = info.ones || [];
  const step = 60 / info.bpm;
  const stAt = (i) => (info.bpm2 && i >= info.bpm2.from ? 60 / info.bpm2.bpm : step);
  const brk = new Set();
  (info.breaks || []).forEach((b) => { for (let k = 0; k < b.eights; k++) brk.add(b.from + k); });
  const intro = info.intro || 0;
  let rp = 0;
  return ones.map((x, i) => {
    if (brk.has(i) || i < intro) return {};
    rp = i > intro && !brk.has(i - 1) && Math.abs(x - ones[i - 1] - 8 * stAt(i - 1)) < stAt(i - 1) / 2 ? rp + 1 : 0;
    const next = ones[i + 1];
    if (next && next - x < 7.5 * stAt(i)) return { br: true };
    return { sq: rp % 4 === 0 };
  });
}

function buildBeats(ones, step, duration, bpm2, flags) {
  beats = [];
  if (!ones || !ones.length) ones = [0];
  // до первой «1» считаем назад с шагом темпа
  for (let m = Math.ceil(ones[0] / step); m >= 1; m--) beats.push({ t: ones[0] - m * step, c: ((8 - m) % 8 + 8) % 8 + 1, cyc: -1 });
  ones.forEach((t, i) => {
    const next = ones[i + 1];
    const st = bpm2 && i >= bpm2.from ? 60 / bpm2.bpm : step; // смена темпа в середине песни
    const n = next ? Math.max(1, Math.round((next - t) / st)) : 8;
    const d = next ? (next - t) / n : step;
    for (let q = 0; q < n; q++) beats.push({ t: t + q * d, c: (q % 8) + 1, cyc: i, ...(q === 0 && flags ? flags[i] : null) });
  });
  const last = ones[ones.length - 1];
  const lastStep = bpm2 ? 60 / bpm2.bpm : step;
  for (let q = 8; last + q * lastStep < duration; q++) beats.push({ t: last + q * lastStep, c: (q % 8) + 1, cyc: ones.length - 1 + Math.floor(q / 8) });
}
// ближайшая доля к моменту t (в секундах трека)
function nearest(t) {
  let lo = 0, hi = beats.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (beats[mid].t <= t) lo = mid; else hi = mid; }
  return Math.abs(beats[hi].t - t) < Math.abs(beats[lo].t - t) ? hi : lo;
}
const need = () => LEVELS[lvl].need;

// окно попадания сужается с уровнем; первые уровни показывают счёт
const windowFor = () => 0.2; // окно попадания ±200 мс на всех уровнях
const countVisible = () => lvl < 12; // кружочки: 4 медленных уровня и 8 одиночных счетов
const rewardNow = () => {
  const max = LEVELS[lvl].pts || REWARD_MAX;
  const base = Math.max(REWARD_MIN, max - Math.max(0, performance.now() - levelStart) / 1000 * DECAY_PER_SEC);
  return Math.max(0, Math.round(base - MISS_PENALTY * levelMisses));
};

function buildCount() {
  $("count").innerHTML = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((n) => `<span data-n="${n}" class="${n % 4 === 0 ? "pt" : ""}">${n}</span>`).join("");
}

function renderTarget() {
  const n = need();
  const mark = LEVELS[lvl].mark;
  if (mark) {
    $("task").textContent = mark === "sq" ? "Попади в «1» в начале квадрата (после каждых 4 восьмёрок)" : "Попади в начало моста (бридж)";
    const t = $("target");
    t.textContent = mark === "sq" ? "1" : "Мост";
    t.style.fontSize = "96px";
    let fs = 96;
    while (t.scrollWidth > t.clientWidth && fs > 20) { fs -= 4; t.style.fontSize = fs + "px"; }
    return;
  }
  $("task").textContent = n.length > 1 ? "Попади в указанные счета за одну восьмёрку" : "Попади в указанный счёт";
  const t = $("target");
  t.innerHTML = n.map((c) => (got.has(c) ? `<span style="opacity:.35">${c}</span>` : c)).join(" · ");
  // высота блока фиксирована: длинные наборы уменьшают шрифт, а не переносятся
  let fs = 96;
  t.style.fontSize = fs + "px";
  while (t.scrollWidth > t.clientWidth && fs > 20) { fs -= 4; t.style.fontSize = fs + "px"; }
}

async function loadTrack(id) {
  const info = await (await fetch(`${id}.json`, { cache: "no-cache" })).json();
  grid = { step: 60 / info.bpm, first: info.first + SHIFT * (60 / info.bpm), duration: info.duration };
  buildBeats(info.ones ? info.ones.map((t) => t + SHIFT * grid.step) : [grid.first], grid.step, grid.duration, info.bpm2, info.ones ? structFlags(info) : null);
  $("song").textContent = `${info.artist ? "👤 " + info.artist + " — " : ""}🎵 ${info.title || id}`;
  // трек целиком в память: перемотка и время воспроизведения без сетевых задержек
  const blob = await (await fetch(info.audio || `${id}.wav`)).blob();
  if (audio.dataset.url) URL.revokeObjectURL(audio.dataset.url);
  audio.dataset.url = URL.createObjectURL(blob);
  audio.src = audio.dataset.url;
  lastAudioTime = 0;
  await new Promise((r) => { audio.onloadedmetadata = r; });
  audio.currentTime = Math.random() * Math.max(0, grid.duration - 30);
}

let pauseUntil = 0; // «послушай немного»: тапы не считаются
async function startLevel() {
  const lv = LEVELS[lvl];
  win = windowFor(lvl);
  got = new Set(); cycle = null; levelMisses = 0;
  renderTarget();
  if (lv.group !== undefined || lv.speed !== undefined) {
    if (lv.group !== undefined && trackIds[lv.group] !== curTrack) {
      pauseUntil = Infinity;
      verdict("good", "Загружаю песню…");
      await loadTrack(trackIds[lv.group]);
      curTrack = trackIds[lv.group];
      if (playing) audio.play();
    }
    if (lv.speed !== undefined) { rate = lv.speed; audio.playbackRate = rate; }
  }
  if (lv.label) {
    verdict("good", lv.label);
    pauseUntil = performance.now() + 5 * grid.step * 1000 / rate;
  } else pauseUntil = 0;
  levelStart = Math.max(performance.now(), pauseUntil === Infinity ? 0 : pauseUntil);
  render();
}

function render() {
  $("lvl").textContent = `${Math.min(lvl + 1, LEVELS.length)} / ${LEVELS.length}`;
  $("reward").textContent = playing ? rewardNow() : REWARD_MAX;
  $("miss").textContent = `${misses} / ${MAX_MISSES}`;
  $("score").textContent = score;
}

function verdict(kind, text) {
  const v = $("verdict");
  v.className = kind;
  v.textContent = text;
}

function miss(text) {
  if (!playing) return;
  misses++; levelMisses++;
  got = new Set(); cycle = null;
  verdict("miss", `${text} (−${MISS_PENALTY})`);
  navigator.vibrate?.(60);
  renderTarget();
  render();
  if (misses >= MAX_MISSES && !DEV) gameOver(false);
}

function hit(c, dt) {
  const a = Math.abs(dt);
  const ms = Math.round(dt * 1000);
  const word = a <= 0.04 ? "Идеально!" : a <= 0.09 ? "Хорошо" : "Неплохо";
  got.add(c);
  verdict(a <= 0.04 ? "perfect" : a <= 0.09 ? "good" : "ok", `${word} ${ms > 0 ? "+" : ""}${ms} мс`);
  if (got.size >= need().length) {
    const r = rewardNow();
    score += r;
    verdict("good", `Уровень пройден: +${r}`);
    if (++lvl >= LEVELS.length) return gameOver(true);
    startLevel();
    return;
  }
  renderTarget();
  render();
}

// журнал нажатий: ?debug=1 показывает его под игрой (и пишет в консоль)
const tapLog = [];
function logTap(t, dt, b, ok) {
  const m = Math.floor(t / 60), sec = (t % 60).toFixed(2).padStart(5, "0");
  const line = `${ok ? "✅" : "❌"} ${curTrack} ${m}:${sec} ур.${lvl + 1} нужно ${need().join("+")} → счёт ${b.c}, ${dt >= 0 ? "+" : "−"}${Math.round(Math.abs(dt) * 1000)} мс (окно ±${Math.round(win * 1000)})`;
  tapLog.unshift(line);
  tapLog.length = Math.min(tapLog.length, 40);
  console.log(line);
  const el = document.getElementById("dbg");
  if (el) el.textContent = tapLog.join("\n");
}

function tap() {
  if (!playing) return start();
  const t = songTime();
  if (performance.now() < pauseUntil) return;
  const b = beats[nearest(t - calib())];
  const dt = (t - calib() - b.t) / rate;
  const c = b.c;
  const mark = LEVELS[lvl].mark;
  const okTap = Math.abs(dt) <= win && need().includes(c) && !got.has(c) && (!mark || b[mark]);
  logTap(t, dt, b, okTap);
  if (okTap) {
    const cyc = b.cyc;
    if (cycle !== cyc) { cycle = cyc; got = new Set(); }
    hit(c, dt);
  } else {
    miss(Math.abs(dt) > win ? "Мимо бита" : mark && need().includes(c) ? (mark === "sq" ? "Это не начало квадрата" : "Это не начало моста") : need().includes(c) ? "Уже было" : `Это счёт ${c}`);
  }
}

function frame() {
  if (!playing) return;
  const wrapped = audio.currentTime < lastAudioTime - 1; // трек зациклился
  lastAudioTime = audio.currentTime;
  const t = songTime();
  const b = beats[nearest(t)];
  document.querySelectorAll("#count span").forEach((s) => {
    const on = countVisible() && Number(s.dataset.n) === b.c && t - b.t > -0.01 && t - b.t < 0.18 * rate;
    s.classList.toggle("on", on);
    s.style.visibility = countVisible() ? "visible" : "hidden";
  });
  // восьмёрка прошла, а не все счета набраны: начинаем заново без штрафа
  if (cycle !== null && (wrapped || b.cyc !== cycle)) { got = new Set(); cycle = null; renderTarget(); }
  $("reward").textContent = rewardNow();
  requestAnimationFrame(frame);
}

async function start() {
  lvl = DEV ? Math.max(0, (parseInt(Q.get("level") || "1", 10) || 1) - 1) : 0; misses = 0; score = 0;
  verdict("", "");
  LEVELS = buildLevels();
  // группы песен: первая — выбранная, остальные случайные из списка
  const shuffled = [...allTracks].sort(() => Math.random() - 0.5);
  const first = TRACK_PARAM || shuffled[0];
  const rest = shuffled.filter((t) => t !== first);
  // у финальной песни должны быть мосты, иначе уровни «начало моста» не пройти
  const last = rest.find((t) => bridgeTracks.includes(t)) || bridgeTracks.find((t) => t !== first) || rest[0] || first;
  const mid = rest.filter((t) => t !== last);
  trackIds = DEV ? [first, first, first, first] : [first, ...[0, 1].map((i) => mid[i % Math.max(1, mid.length)] || first), last];
  curTrack = null; rate = 1; audio.playbackRate = 1;
  playing = true;
  $("stop").style.display = "";
  $("tap").textContent = "👆 Клик (Пробел)";
  audio.play().catch(() => {}); // сразу, пока жив жест пользователя (iOS)
  await startLevel();
  audio.play().catch(() => {});
  requestAnimationFrame(frame);
}

// результат уходит в лидерборд бота (нужен запуск из Telegram: есть initData)
function submitScore(points) {
  const initData = window.Telegram?.WebApp?.initData;
  if (!initData) return;
  const base = location.hostname.endsWith("github.io") ? "https://uncoiled-coherence-florist.ngrok-free.dev" : "";
  fetch(base + "/api/rhythm/score", {
    method: "POST",
    headers: { "Authorization": "tma " + initData, "Content-Type": "application/json", "ngrok-skip-browser-warning": "1" },
    body: JSON.stringify({ score: points }),
  }).then((r) => r.ok && verdict("good", "Результат сохранён в лидерборде 🏆")).catch(() => {});
}

function gameOver(won, manual) {
  playing = false;
  audio.pause();
  $("stop").style.display = "none";
  $("tap").textContent = `${won ? "🏆 Победа! Все уровни пройдены" : manual ? "Игра завершена" : "Игра окончена"}: ${score} очков. Ещё раз?`;
  document.querySelectorAll("#count span").forEach((s) => s.classList.remove("on"));
  const h = JSON.parse(localStorage.getItem("rhythmHistory") || "[]");
  if (!DEV) h.unshift({ d: Date.now(), lvl: Math.min(lvl + 1, LEVELS.length), of: LEVELS.length, score, won, song: $("song").textContent.replace(/^🎵\s*/, "") });
  if (!DEV) localStorage.setItem("rhythmHistory", JSON.stringify(h.slice(0, 30)));
  if (!DEV && score > 0) submitScore(score);
  renderHistory();
  render();
}

function renderHistory() {
  const h = JSON.parse(localStorage.getItem("rhythmHistory") || "[]");
  $("history").innerHTML = h.length
    ? h.map((r) => {
        const dt = new Date(r.d);
        const when = dt.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }) + " " + dt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
        return `<div class="hrow"><span>${when}</span><span>${r.won ? "🏆" : "ур."} ${r.lvl}/${r.of}</span><b>${r.score}</b></div>`;
      }).join("")
    : '<div class="muted">Пока нет попыток</div>';
}

async function devPicker() {
  const titles = await Promise.all(allTracks.map((id) => fetch(`${id}.json`, { cache: "no-cache" }).then((r) => r.json()).then((j) => j.title).catch(() => id)));
  const box = document.createElement("div");
  box.style.cssText = "margin:8px 0;display:flex;gap:8px";
  const sel = document.createElement("select");
  sel.style.cssText = "flex:1;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);font-size:15px";
  allTracks.forEach((id, i) => sel.add(new Option(`${titles[i]} (${id})`, id, false, id === TRACK_PARAM)));
  const lv = document.createElement("input");
  lv.type = "number"; lv.min = 1; lv.value = Q.get("level") || 1;
  lv.title = "Начальный уровень";
  lv.style.cssText = "width:70px;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);font-size:15px";
  const go = () => { location.search = `?dev=1&track=${sel.value}&level=${Math.max(1, parseInt(lv.value, 10) || 1)}`; };
  sel.onchange = go; lv.onchange = go;
  const cap = document.createElement("span");
  cap.textContent = "уровень";
  cap.style.cssText = "align-self:center;font-size:12px;color:var(--hint)";
  box.append(sel, cap, lv);
  $("sub").after(box);
}

(async () => {
  buildCount();
  { const d = document.createElement("pre"); d.id = "dbg"; d.style.cssText = "font-size:11px;white-space:pre-wrap;color:#9fb;margin-top:10px"; $("history").after(d); }
  renderHistory();
  if (DEV) $("sub").textContent = "🛠 Режим разработчика: промахи не считаются, журнал нажатий внизу";
  allTracks = await (await fetch("tracks.json", { cache: "no-cache" })).json();
  bridgeTracks = (await Promise.all(allTracks.map((id) => fetch(`${id}.json`).then((r) => r.json())
    .then((j) => (j.ones && structFlags(j).some((f) => f.br) ? id : null)).catch(() => null)))).filter(Boolean);
  audio = new Audio();
  audio.loop = true;
  if (DEV) { TRACK_PARAM = TRACK_PARAM || allTracks[0]; await devPicker(); }
  const t0 = TRACK_PARAM || allTracks[Math.floor(Math.random() * allTracks.length)];
  await loadTrack(t0);
  $("stop").onclick = () => playing && gameOver(false, true);
  $("tap").addEventListener("pointerdown", (e) => { e.preventDefault(); tap(); });
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !e.repeat) { e.preventDefault(); tap(); }
  });
})();
