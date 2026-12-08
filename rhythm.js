const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const TRACK_PARAM = Q.get("track"); // без параметра песни выбираются случайно
const SHIFT = parseInt(Q.get("shift") || "0", 10); // сдвиг «1» в битах, если догадка неверна
const MAX_MISSES = 5;
const MISS_PENALTY = 3;
const REWARD_MAX = 10;
const REWARD_MIN = 1;
const DECAY_PER_SEC = 0.5; // чем дольше думаем, тем меньше награда
const SPEED_UP = 1.2;
// как в Agua: одиночные счета → быстрее → новая песня → наборы счетов; batch = 7 случайных счетов подряд
const PLAN = [
  { need: [1], group: 0, label: "Поймай ритм и начнём!" },
  { need: [5] }, { need: [3] }, { need: [7] }, { need: [2] }, { need: [6] }, { need: [4] }, { need: [8] },
  { need: [1], speed: SPEED_UP, label: "А если немного побыстрее?" },
  { batch: 7 },
  { need: [1], group: 1, speed: 1, label: "Пора сменить пластинку!" },
  { batch: 7 },
  { need: [1], speed: SPEED_UP, label: "И прибавим скорости!" },
  { batch: 7 },
  { need: [1, 2, 3, 4, 5, 6, 7, 8], group: 2, speed: 1, label: "Следующий трек! Попади во все счета" },
  { need: [1, 5] }, { need: [2, 5, 8] }, { need: [1, 4, 7] }, { need: [1, 3, 5, 7] }, { need: [2, 4, 6, 8] },
  { need: [1, 2, 3, 5, 6, 7] },
  { need: [1, 6], speed: SPEED_UP, label: "А если так?" },
  { need: [2, 4] }, { need: [2, 3, 6, 8], pts: 15 }, { need: [3, 5] }, { need: [2, 4, 5, 7], pts: 15 },
  { need: [1, 4, 5, 8], group: 3, speed: 1, label: "Финальная песня!" },
  { need: [3, 4, 7], pts: 15 }, { need: [1, 2, 4, 6, 7], pts: 15 },
  { need: [2, 8], speed: SPEED_UP, label: "Финал на повышенной скорости" },
  { need: [1, 3, 6, 8], pts: 20 }, { need: [2, 3, 5, 7, 8], pts: 20 },
];
let LEVELS = [];
let trackIds = []; // песни по группам (меняются в ходе игры)

function buildLevels() {
  const out = [];
  let prev = 1;
  PLAN.forEach((l) => {
    if (l.batch) {
      const pool = [1, 2, 3, 4, 5, 6, 7, 8].filter((c) => c !== prev);
      for (let i = 0; i < l.batch; i++) {
        const j = Math.floor(Math.random() * pool.length);
        const c = pool.splice(j, 1)[0];
        out.push({ need: [c] });
        if (!pool.length) pool.push(...[1, 2, 3, 4, 5, 6, 7, 8].filter((x) => x !== c));
        prev = c;
      }
    } else { out.push(l); prev = l.need[l.need.length - 1]; }
  });
  return out;
}

let allTracks = [];
let grid = null; // { step, first, duration }
let audio = null;
let loops = 0;
let lastAudioTime = 0;
let playing = false;

let curTrack = null;
let lvl, misses, score, win, levelStart, levelMisses, got, cycle;

let rate = 1;
const calib = () => (Number($("calib").value) / 1000) * rate;
const songTime = () => loops * grid.duration + audio.currentTime;
const beatTime = (k) => grid.first + k * grid.step + calib();
let onesK = [0]; // индексы битов сетки, на которых «1» (после мостов сдвигаются)
const oneBefore = (k) => {
  let r = onesK[0];
  for (const o of onesK) { if (o <= k) r = o; else break; }
  return r;
};
const countOf = (k) => ((((k - oneBefore(k)) % 8) + 8) % 8) + 1;
const cycleOf = (k) => oneBefore(k) + 8 * Math.floor((k - oneBefore(k)) / 8);
const need = () => LEVELS[lvl].need;

// окно попадания сужается с уровнем; первые уровни показывают счёт
const windowFor = (i) => Math.max(0.08, 0.19 - 0.008 * i);
const countVisible = () => $("showcount").checked && lvl < 3;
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
  $("task").textContent = n.length > 1 ? "Попади в указанные счета за одну восьмёрку" : "Попади в указанный счёт";
  $("target").innerHTML = n.map((c) => (got.has(c) ? `<span style="opacity:.35">${c}</span>` : c)).join(" · ");
}

async function loadTrack(id) {
  const info = await (await fetch(`${id}.json`, { cache: "no-cache" })).json();
  grid = { step: 60 / info.bpm, first: info.first + SHIFT * (60 / info.bpm), duration: info.duration };
  onesK = info.ones ? info.ones.map((t) => Math.round((t - grid.first) / grid.step)) : [0];
  $("song").textContent = `${info.artist ? "👤 " + info.artist + " — " : ""}🎵 ${info.title || id}`;
  audio.src = info.audio || `${id}.wav`;
  loops = 0; lastAudioTime = 0;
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
    if (lv.label) {
      verdict("good", lv.label);
      pauseUntil = performance.now() + 5 * grid.step * 1000 / rate;
    } else pauseUntil = 0;
  }
  levelStart = Math.max(performance.now(), pauseUntil === Infinity ? 0 : pauseUntil);
  render();
}

function render() {
  $("lvl").textContent = `${lvl + 1} / ${LEVELS.length}`;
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
  if (misses >= MAX_MISSES) gameOver(false);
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

function tap() {
  if (!playing) return start();
  const t = songTime();
  const k = Math.round((t - grid.first - calib()) / grid.step);
  if (performance.now() < pauseUntil) return;
  const dt = (t - beatTime(k)) / rate;
  const c = countOf(k);
  if (Math.abs(dt) <= win && need().includes(c) && !got.has(c)) {
    const cyc = cycleOf(k);
    if (cycle !== cyc) { cycle = cyc; got = new Set(); }
    hit(c, dt);
  } else {
    miss(Math.abs(dt) > win ? "Мимо бита" : need().includes(c) ? "Уже было" : `Это счёт ${c}`);
  }
}

function frame() {
  if (!playing) return;
  if (audio.currentTime < lastAudioTime - 1) loops++; // трек зациклился
  lastAudioTime = audio.currentTime;
  const t = songTime();
  const k = Math.round((t - grid.first - calib()) / grid.step);
  document.querySelectorAll("#count span").forEach((s) => {
    const on = countVisible() && Number(s.dataset.n) === countOf(k) && Math.abs(t - beatTime(k)) < 0.09;
    s.classList.toggle("on", on);
    s.style.visibility = countVisible() || !$("showcount").checked ? "visible" : "hidden";
  });
  // восьмёрка прошла, а не все счета набраны: начинаем заново без штрафа
  if (cycle !== null && k > cycle + 8) { got = new Set(); cycle = null; renderTarget(); }
  $("reward").textContent = rewardNow();
  requestAnimationFrame(frame);
}

async function start() {
  lvl = 0; misses = 0; score = 0;
  verdict("", "");
  LEVELS = buildLevels();
  // группы песен: первая — выбранная, остальные случайные из списка
  const shuffled = [...allTracks].sort(() => Math.random() - 0.5);
  const first = TRACK_PARAM || shuffled[0];
  const rest = shuffled.filter((t) => t !== first);
  trackIds = [first, ...[0, 1, 2].map((i) => rest[i % Math.max(1, rest.length)] || first)];
  curTrack = null; rate = 1; audio.playbackRate = 1;
  playing = true;
  $("stop").style.display = "";
  $("tap").textContent = "👆 Клик (Пробел)";
  audio.play().catch(() => {}); // сразу, пока жив жест пользователя (iOS)
  await startLevel();
  audio.play().catch(() => {});
  requestAnimationFrame(frame);
}

function gameOver(won, manual) {
  playing = false;
  audio.pause();
  $("stop").style.display = "none";
  $("tap").textContent = `${won ? "🏆 Победа! Все уровни пройдены" : manual ? "Игра завершена" : "Игра окончена"}: ${score} очков. Ещё раз?`;
  document.querySelectorAll("#count span").forEach((s) => s.classList.remove("on"));
  render();
}

(async () => {
  buildCount();
  allTracks = await (await fetch("tracks.json", { cache: "no-cache" })).json();
  audio = new Audio();
  audio.loop = true;
  const t0 = TRACK_PARAM || allTracks[Math.floor(Math.random() * allTracks.length)];
  await loadTrack(t0);
  $("stop").onclick = () => playing && gameOver(false, true);
  $("calib").value = localStorage.getItem("rhythmCalib") || 0;
  const showCalib = () => ($("calibv").textContent = `${$("calib").value} мс`);
  $("calib").oninput = () => { localStorage.setItem("rhythmCalib", $("calib").value); showCalib(); };
  showCalib();
  $("tap").addEventListener("pointerdown", (e) => { e.preventDefault(); tap(); });
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !e.repeat) { e.preventDefault(); tap(); }
  });
})();
