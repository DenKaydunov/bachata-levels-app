const $ = (id) => document.getElementById(id);
const audio = new Audio();
audio.preservesPitch = true;
audio.webkitPreservesPitch = true;

let tracks = []; // [{id, title, artist, bpm, first, ...}]
let cur = 0;
let rate = 1;

const marksKey = (id) => `trainerMarks:${id}`;
let devOn = false;
const introKey = (id) => `trainerIntro:${id}`;
// вступление: ручная отметка начала 1-го квадрата важнее значения из json
const introOf = (tr) => { const v = localStorage.getItem(introKey(tr.id)); return v !== null ? Number(v) : tr.intro || 0; };
const getMarks = (id) => JSON.parse(localStorage.getItem(marksKey(id)) || "[]");
// у нового трека без разметки темпа нет: его выводим из ручных меток (расстояние между «1» = 8 счётов)
function trackStep(tr) {
  if (tr.bpm) return 60 / tr.bpm;
  const m = devOn ? getMarks(tr.id) : [];
  if (m.length < 2) return 0;
  const gaps = m.slice(1).map((x, i) => x - m[i]).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] / 8;
}
// темп может меняться внутри трека: bpm2 = {from: индекс «1», bpm}
function stepAt(tr, i) {
  const base = trackStep(tr);
  return tr.bpm2 && i >= tr.bpm2.from ? 60 / tr.bpm2.bpm : base;
}
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
// все «1» с номером восьмёрки внутри квадрата (rp); квадрат кончается там, где расстояние между «1» не равно 8 счётам
function activeOnes(tr) {
  const m = devOn ? getMarks(tr.id) : [];
  const step = trackStep(tr);
  if (m.length) {
    const out = [];
    m.forEach((x, i) => {
      const end = i + 1 < m.length ? m[i + 1] : audio.duration || 1e9;
      for (let j = 0, p = x; p < end - (step || 1) / 2; j++, p += 8 * (step || 1e9)) out.push({ t: p, rp: j });
    });
    return out;
  }
  // проигрыш: восьмёрки вне квадрата (breaks в json: [{from, eights}])
  const brk = new Set();
  (tr.breaks || []).forEach((b) => { for (let k = 0; k < b.eights; k++) brk.add(b.from + k); });
  let rp = 0;
  return tr.ones.map((x, i) => {
    if (brk.has(i)) return { t: x, rp: -2 };
    if (i < introOf(tr)) return { t: x, rp: -1, ri: i };
    rp = i > introOf(tr) && !brk.has(i - 1) && Math.abs(x - tr.ones[i - 1] - 8 * stepAt(tr, i - 1)) < stepAt(tr, i - 1) / 2 ? rp + 1 : 0;
    return { t: x, rp };
  });
}

// считаем от ближайшей предыдущей «1»: после моста музыка сдвигается, и «1» встаёт в другое место
function stateAt(tr, pos) {
  const ones = activeOnes(tr);
  const step = trackStep(tr);
  if (!ones.length || !step) return null;
  if (pos < ones[0].t - step / 2) return { count: 0, eight: 0, bridge: false, idx: 0, intro: true, pre: true };
  let j = 0;
  for (let i = 0; i < ones.length; i++) { if (ones[i].t <= pos + step / 2) j = i; else break; }
  const next = ones[j + 1];
  const st = stepAt(tr, j);
  let n = Math.round((pos - ones[j].t) / st);
  // из-за дрейфа темпа счёт не должен уходить за 8 до следующей «1» (иначе восьмёрка мигает)
  if (next && n > 7) n = 7;
  return {
    count: ((n % 8) + 8) % 8 + 1,
    idx: j,
    intro: ones[j].rp < 0,
    brk: ones[j].rp === -2,
    eight: (ones[j].rp === -1 ? ones[j].ri : Math.max(ones[j].rp, 0)) % 4,
    bridge: !!next && next.t - ones[j].t < 7.5 * st && Math.floor(n / 8) >= 0 && n >= 0,
  };
}

// клетки квадрата по периметру: сверху вправо, справа вниз, снизу влево, слева вверх
const SQ = [];
for (let i = 0; i < 8; i++) SQ.push([4, i + 1]);
for (let i = 0; i < 8; i++) SQ.push([i + 5, 8]);
for (let i = 0; i < 8; i++) SQ.push([12, 7 - i]);
for (let i = 0; i < 8; i++) SQ.push([11 - i, 0]);
function buildSquare() {
  SQ.forEach(([r, c], i) => {
    const n = (i % 8) + 1;
    const d = document.createElement("div");
    d.className = `c ${i >= 28 ? "pt acc" : ""}`;
    d.style.gridArea = `${r + 1} / ${c + 1}`;
    d.dataset.i = i;
    d.textContent = n;
    $("square").appendChild(d);
  });
  // стрелки восьмёрок в углах, как на рисунке: куда идёт счёт
  [["→ 1", 6, 2, "start"], ["↓ 2", 6, 8, "end"], ["3 ←", 12, 8, "end"], ["↑ 4", 12, 2, "start"]].forEach(([txt, r, c, al], e) => {
    const d = document.createElement("div");
    d.className = "arr";
    d.style.gridArea = `${r} / ${c}`;
    d.style.justifySelf = al;
    d.style.alignSelf = e < 2 ? "start" : "end";
    d.dataset.e = e;
    d.textContent = txt;
    $("square").appendChild(d);
  });
  // мост — столбик из 4 клеток над левым верхним углом: 1 снизу, 4 сверху
  for (let k = 1; k <= 4; k++) {
    const d = document.createElement("div");
    d.className = "c br";
    d.style.gridArea = `${4 - k + 1} / 1`;
    d.dataset.k = k;
    d.textContent = k;
    $("square").appendChild(d);
  }
}

function buildCount() {
  $("count").innerHTML = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((n) => `<span data-n="${n}" class="${n % 4 === 0 ? "pt" : ""}">${n}</span>`).join("");
}

function renderList() {
  const pick = $("pick"), pl = $("picklist");
  $("title").textContent = tracks[cur].title;
  pl.innerHTML = tracks.map((t, i) => `<div data-i="${i}" class="${i === cur ? "cur" : ""}">${t.title}${t.artist ? ` — ${t.artist}` : ""}</div>`).join("");
  pl.querySelectorAll("div").forEach((d) => (d.onclick = () => { pl.hidden = true; pick.classList.remove("open"); select(Number(d.dataset.i), false); }));
  pick.onclick = () => { pl.hidden = !pl.hidden; pick.classList.toggle("open", !pl.hidden); };
  if (!window.__pickClose) {
    window.__pickClose = true;
    document.addEventListener("click", (e) => { if (!e.target.closest(".pickwrap")) { $("picklist").hidden = true; $("pick").classList.remove("open"); } });
  }
}

let select = function (i, play) {
  cur = i;
  const t = tracks[i];
  audio.src = t.audio;
  audio.playbackRate = rate;
  $("artist").textContent = t.artist || "";
  renderList();
  updateTempo();
  if (play) audio.play();
};

function updateTempo() {
  $("pct").textContent = `${Math.round(rate * 100)}%`;
  $("bpm").textContent = tracks[cur].bpm ? `⏱ ${Math.round(tracks[cur].bpm * rate)}` : "";
}

function setRate(r) {
  rate = Math.min(1.5, Math.max(0.5, Math.round(r * 100) / 100));
  audio.playbackRate = rate;
  updateTempo();
}

// структура песни: вступление / квадраты (по 4 восьмёрки) / мосты
let structSig = "", blocks = [], blockOf = [];
function buildStructure(tr) {
  const ones = activeOnes(tr);
  const step = trackStep(tr);
  blocks = []; blockOf = [];
  if (!ones.length || !step) return;
  let run = 0, sq = 0, ni = 0, lastKey = null;
  ones.forEach((o, i) => {
    const next = ones[i + 1];
    let kind, key;
    if (o.rp === -1) { kind = "intro"; key = "intro" + Math.floor(o.ri / 4); }
    else if (o.rp === -2) { kind = "break"; key = "break" + (blocks.length && blocks[blocks.length - 1].kind === "break" && lastKey !== null && String(lastKey).startsWith("break") ? lastKey.slice(5) : i); }
    else if (next && next.t - o.t < 7.5 * stepAt(tr, i)) { kind = "bridge"; key = "bridge" + i; }
    else { kind = "square"; if (o.rp === 0) run++; key = `sq${run}_${Math.floor(o.rp / 4)}`; }
    if (key !== lastKey) {
      blocks.push({ kind, start: o.t, first: i, n: 0, num: kind === "square" ? ++sq : kind === "intro" ? ++ni : 0 });
      lastKey = key;
    }
    blocks[blocks.length - 1].n++;
    blockOf.push(blocks.length - 1);
  });
  blocks.forEach((b, k) => { b.end = k + 1 < blocks.length ? blocks[k + 1].start : tr.duration || audio.duration || b.start; });
  blocks[0].start = 0;
  const box = $("struct");
  box.innerHTML = "";
  blocks.forEach((b, k) => {
    const d = document.createElement("div");
    d.className = `blk k-${b.kind}`;
    const name = b.kind === "intro" ? (introOf(tr) > 4 ? `Вступление ${b.num}` : "Вступление") : b.kind === "break" ? "Проигрыш" : b.kind === "bridge" ? "Мост" : `Квадрат ${b.num}${b.n < 4 ? ` · ${b.n} ${b.n === 1 ? "восьмёрка" : "восьмёрки"}` : ""}`;
    const dots = b.kind === "square" || b.kind === "intro" ? Array.from({ length: b.n }, () => "<i></i>").join("") : "";
    d.innerHTML = `<span class="tm">${fmt(b.start)}</span><b>${name}</b><span class="dots">${dots}</span>`;
    d.onclick = () => { audio.currentTime = b.start; };
    box.appendChild(d);
  });
}
let lastBlock = -1;
function paintStructure(st) {
  const bi = st.none ? -1 : blockOf[st.idx];
  [...$("struct").children].forEach((d, k) => {
    const on = k === bi;
    d.classList.toggle("on", on);
    d.classList.toggle("past", bi >= 0 && k < bi);
    if (on) {
      d.querySelectorAll("i").forEach((x, m) => x.classList.toggle("on", m <= st.idx - blocks[k].first));
      if (k !== lastBlock) {
        lastBlock = k;
        const box = $("struct");
        if (!box.matches(":hover") && (d.offsetTop < box.scrollTop || d.offsetTop + d.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = d.offsetTop - 40;
      }
    }
  });
}

function frame() {
  const t = tracks[cur];
    // задержка вывода — реальное время, а позиция в треке идёт со скоростью rate
  const pos = audio.currentTime;
  const st = stateAt(t, pos) || { count: 0, eight: 0, bridge: false, none: true };
  const cnt = st.count;
  const off = st.none || st.pre;
  const sig = `${t.id}|${devOn}|${devOn ? localStorage.getItem(marksKey(t.id)) : ""}|${audio.duration || 0}|${introOf(t)}`;
  if (sig !== structSig) { structSig = sig; buildStructure(t); }
  paintStructure(st);
    document.querySelectorAll("#count span").forEach((s) => {
    s.classList.toggle("on", !off && Number(s.dataset.n) === cnt);
  });
  const cur8 = st.eight * 8 + cnt - 1;
  document.querySelectorAll("#square .c:not(.br)").forEach((c) => {
    const i = Number(c.dataset.i);
    c.classList.toggle("on", !off && !st.bridge && i === cur8);
    c.classList.toggle("done", !off && (st.bridge || i < cur8));
  });
  document.querySelectorAll("#square .arr").forEach((a) => a.classList.toggle("on", !off && !st.bridge && Number(a.dataset.e) === st.eight));
  document.querySelectorAll("#square .br").forEach((c) => c.classList.toggle("on", !off && st.bridge && Number(c.dataset.k) === ((cnt - 1) % 4) + 1));
  $("square").classList.toggle("isbridge", !off && !st.intro && st.bridge);
  $("sqeight").textContent = !st.none ? (st.brk ? "Проигрыш" : st.intro ? "Вступление" : st.bridge ? "МОСТ" : `${st.eight + 1} / 4`) : "–";
  $("sqnote").textContent = st.pre ? "" : st.none ? "разметки нет" : st.bridge ? "бридж: 4 счёта, дальше новый квадрат с «1»" : st.eight === 3 && cnt >= 7 ? "подводка к новому квадрату" : "восьмёрка";
  if (audio.duration) {
    $("cur").textContent = fmt(audio.currentTime);
    $("dur").textContent = fmt(audio.duration);
    if (!seeking) $("seek").value = Math.round((audio.currentTime / audio.duration) * 1000);
  }
  requestAnimationFrame(frame);
}

let seeking = false;

// какие блоки показывать: ученику на старте хватает счёта, продвинутым — квадрат и структура
const VIEW_PRESETS = { count: { count: true, square: false, struct: false }, square: { count: true, square: true, struct: false }, all: { count: true, square: true, struct: true } };
let view = (() => { try { return { ...VIEW_PRESETS.all, ...JSON.parse(localStorage.getItem("trainerView") || "{}") }; } catch (e) { return { ...VIEW_PRESETS.all }; } })();

function applyView() {
  localStorage.setItem("trainerView", JSON.stringify(view));
  $("v-count").checked = view.count;
  $("v-square").checked = view.square;
  $("v-struct").checked = view.struct;
  $("sqbox").hidden = !view.count && !view.square;
  $("sqbox").querySelector("legend").textContent = view.square ? "Музыкальный квадрат" : "Счёт";
  $("square").classList.toggle("only-count", !view.square);
  $("square").classList.toggle("no-count", !view.count);
  $("structbox").hidden = !view.struct;
  document.querySelectorAll("[data-preset]").forEach((b) => {
    const p = VIEW_PRESETS[b.dataset.preset];
    b.classList.toggle("on", Object.keys(p).every((k) => p[k] === view[k]));
  });
}

(async () => {
  buildCount();
  buildSquare();
  [["v-count", "count"], ["v-square", "square"], ["v-struct", "struct"]].forEach(([id, k]) => ($(id).onchange = () => { view[k] = $(id).checked; applyView(); }));
  document.querySelectorAll("[data-preset]").forEach((b) => (b.onclick = () => { view = { ...VIEW_PRESETS[b.dataset.preset] }; applyView(); }));
  applyView();
  const ids = await (await fetch("tracks.json", { cache: "no-cache" })).json();
  // трек из списка без json (ещё не добавлен) не должен ломать весь тренажёр
  tracks = (await Promise.all(ids.map(async (id) => {
    const info = await fetch(`${id}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!info) return null;
    return { id, title: info.title || id, artist: info.artist || "", audio: info.audio, bpm: info.bpm || null, ones: info.ones || [], intro: info.intro || 0, breaks: info.breaks || [], bpm2: info.bpm2 || null };
  }))).filter(Boolean);
  const wanted = tracks.findIndex((t) => t.id === new URLSearchParams(location.search).get("track"));
  select(wanted >= 0 ? wanted : 0, false);


  $("play").onclick = () => (audio.paused ? audio.play() : audio.pause());
  audio.onplay = () => ($("play").textContent = "⏸");
  audio.onpause = () => ($("play").textContent = "▶️");
  audio.onended = () => {
    if ($("auto").checked) select((cur + 1) % tracks.length, true);
  };
  $("seek").oninput = () => { seeking = true; };
  $("seek").onchange = () => {
    if (audio.duration) audio.currentTime = ($("seek").value / 1000) * audio.duration;
    seeking = false;
  };
  $("vol").oninput = () => (audio.volume = $("vol").value / 100);
  audio.volume = $("vol").value / 100;
  $("slower").onclick = () => setRate(rate - 0.05);
  $("faster").onclick = () => setRate(rate + 0.05);
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target.tagName !== "INPUT") { e.preventDefault(); $("play").click(); }
  });
  const showMarks = () => ($("marks").textContent = getMarks(tracks[cur].id).length ? `меток: ${getMarks(tracks[cur].id).length}` : "авто");
  const mark = () => {
    if (audio.paused) return;
    const id = tracks[cur].id;
    const m = getMarks(id).filter((x) => Math.abs(x - audio.currentTime) > 0.3);
    m.push(Math.round((audio.currentTime) * 1000) / 1000);
    m.sort((a, b) => a - b);
    localStorage.setItem(marksKey(id), JSON.stringify(m));
    showMarks();
  };
  const setDev = (on) => {
    localStorage.setItem("trainerDev", on ? "1" : "0");
    devOn = on;
    $("dev").style.display = on ? "" : "none";
    $("devmode").checked = on;
  };
  $("devmode").onchange = () => setDev($("devmode").checked);
  setDev(new URLSearchParams(location.search).get("dev") === "1" || localStorage.getItem("trainerDev") === "1");
  $("mark").onclick = mark;
  const showSq = () => {
    const tr = tracks[cur];
    const n = introOf(tr);
    $("sqstart").textContent = tr.ones[n] !== undefined ? `квадрат с ${fmt(tr.ones[n])} (вступление: ${n})` : "не задано";
  };
  const markSquare = () => {
    const tr = tracks[cur];
    const step = trackStep(tr);
    if (!tr.ones.length || !step) return;
    let i = tr.ones.findIndex((x) => x >= audio.currentTime - step / 2);
    if (i < 0) i = tr.ones.length - 1;
    localStorage.setItem(introKey(tr.id), String(i));
    showSq();
  };
  $("sqmark").onclick = markSquare;
  $("sqcopy").onclick = () => {
    const out = {};
    tracks.forEach((tr) => { if (localStorage.getItem(introKey(tr.id)) !== null) out[tr.id] = { intro: introOf(tr), t: tr.ones[introOf(tr)] }; });
    navigator.clipboard?.writeText(JSON.stringify(out));
    $("sqstart").textContent = `скопировано: ${Object.keys(out).length} песен`;
  };
  $("sqreset").onclick = () => { localStorage.removeItem(introKey(tracks[cur].id)); showSq(); };
  setInterval(() => { if (devOn) showSq(); }, 500);
  $("unmark").onclick = () => { localStorage.removeItem(marksKey(tracks[cur].id)); showMarks(); };
  $("copymarks").onclick = () => navigator.clipboard?.writeText(JSON.stringify({ track: tracks[cur].id, marks: getMarks(tracks[cur].id) }));
  document.addEventListener("keydown", (e) => { if (e.code === "KeyM") mark(); });
  const oldSelect = select;
  select = (i, p) => { oldSelect(i, p); showMarks(); };
  showMarks();
  requestAnimationFrame(frame);
})();
