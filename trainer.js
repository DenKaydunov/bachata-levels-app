const $ = (id) => document.getElementById(id);
const audio = new Audio();
audio.preservesPitch = true;
audio.webkitPreservesPitch = true;

let tracks = []; // [{id, title, artist, bpm, first, ...}]
let cur = 0;
let rate = 1;

const marksKey = (id) => `trainerMarks:${id}`;
const getMarks = (id) => JSON.parse(localStorage.getItem(marksKey(id)) || "[]");
// из ручных меток строим все «1»: каждые 8 счётов, до следующей метки (мост = короткий отрезок)
function expandMarks(marks, step, duration) {
  const out = [];
  marks.forEach((m, i) => {
    const end = i + 1 < marks.length ? marks[i + 1] : duration;
    for (let x = m; x < end - step / 2; x += 8 * step) out.push(x);
  });
  return out;
}
// все «1» с номером восьмёрки внутри квадрата (rp); квадрат кончается там, где расстояние между «1» не равно 8 счётам
function activeOnes(tr) {
  const m = getMarks(tr.id);
  if (m.length) {
    const out = [];
    m.forEach((x, i) => {
      const end = i + 1 < m.length ? m[i + 1] : audio.duration || 1e9;
      for (let j = 0, p = x; p < end - tr.step / 2; j++, p += 8 * tr.step) out.push({ t: p, rp: j });
    });
    return out;
  }
  let rp = 0;
  return tr.ones.map((x, i) => {
    rp = i && Math.abs(x - tr.ones[i - 1] - 8 * tr.step) < tr.step / 2 ? rp + 1 : 0;
    return { t: x, rp };
  });
}

// считаем от ближайшей предыдущей «1»: после моста музыка сдвигается, и «1» встаёт в другое место
function stateAt(tr, pos) {
  const ones = activeOnes(tr);
  let j = 0;
  for (let i = 0; i < ones.length; i++) { if (ones[i].t <= pos + tr.step / 2) j = i; else break; }
  const n = Math.round((pos - ones[j].t) / tr.step);
  const next = ones[j + 1];
  return {
    count: ((n % 8) + 8) % 8 + 1,
    eight: ones[j].rp % 4,
    bridge: !!next && next.t - ones[j].t < 7.5 * tr.step && Math.floor(n / 8) >= 0 && n >= 0,
  };
}

// клетки квадрата по периметру: сверху вправо, справа вниз, снизу влево, слева вверх
const SQ = [];
for (let i = 0; i < 8; i++) SQ.push([0, i + 1]);
for (let i = 0; i < 8; i++) SQ.push([i + 1, 8]);
for (let i = 0; i < 8; i++) SQ.push([8, 7 - i]);
for (let i = 0; i < 8; i++) SQ.push([7 - i, 0]);
function buildSquare() {
  SQ.forEach(([r, c], i) => {
    const n = (i % 8) + 1;
    const d = document.createElement("div");
    d.className = `c ${n % 4 === 0 ? "pt" : ""} ${i >= 30 ? "acc" : ""}`;
    d.style.gridArea = `${r + 1} / ${c + 1}`;
    d.dataset.i = i;
    d.textContent = n;
    $("square").appendChild(d);
  });
}

function buildCount() {
  $("count").innerHTML = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((n) => `<span data-n="${n}" class="${n % 4 === 0 ? "pt" : ""}">${n}</span>`).join("");
}

function renderList() {
  $("list").innerHTML = tracks.map((t, i) =>
    `<button class="btn ${i === cur ? "cur" : ""}" data-i="${i}">🎵 ${t.title}${t.artist ? ` — ${t.artist}` : ""}</button>`).join("");
  $("list").querySelectorAll("button").forEach((b) => (b.onclick = () => select(Number(b.dataset.i), true)));
}

let select = function (i, play) {
  cur = i;
  const t = tracks[i];
  audio.src = t.audio;
  audio.playbackRate = rate;
  $("title").textContent = t.title;
  $("artist").textContent = t.artist || "";
  renderList();
  updateTempo();
  if (play) audio.play();
};

function updateTempo() {
  $("pct").textContent = `${Math.round(rate * 100)}%`;
  $("bpm").textContent = `⏱ ${Math.round(tracks[cur].bpm * rate)}`;
}

function setRate(r) {
  rate = Math.min(1.5, Math.max(0.5, Math.round(r * 100) / 100));
  audio.playbackRate = rate;
  updateTempo();
}

function frame() {
  const t = tracks[cur];
  const step = 60 / t.bpm;
  // задержка вывода — реальное время, а позиция в треке идёт со скоростью rate
  const pos = audio.currentTime;
  const playing = !audio.paused;
  const st = stateAt(t, pos);
  const cnt = st.count;
    document.querySelectorAll("#count span").forEach((s) => {
    s.classList.toggle("on", playing && Number(s.dataset.n) === cnt);
  });
  const cur8 = st.eight * 8 + cnt - 1;
  document.querySelectorAll("#square .c").forEach((c) => {
    const i = Number(c.dataset.i);
    c.classList.toggle("on", playing && !st.bridge && i === cur8);
    c.classList.toggle("done", playing && (st.bridge || i < cur8));
  });
  $("bridge").classList.toggle("live", playing && st.bridge);
  document.querySelectorAll("#bridge span").forEach((s, i) => s.classList.toggle("on", playing && st.bridge && i === (cnt - 1) % 4));
  $("sqeight").textContent = playing ? `${st.eight + 1} / 4` : "–";
  $("sqnote").textContent = playing ? (st.bridge ? "мост" : st.eight === 3 && cnt >= 7 ? "подводка к новому квадрату" : "восьмёрка") : "";
  if (audio.duration) {
    $("cur").textContent = fmt(audio.currentTime);
    $("dur").textContent = fmt(audio.duration);
    if (!seeking) $("seek").value = Math.round((audio.currentTime / audio.duration) * 1000);
  }
  requestAnimationFrame(frame);
}

let seeking = false;

(async () => {
  buildCount();
  buildSquare();
  const ids = await (await fetch("tracks.json")).json();
  tracks = await Promise.all(ids.map(async (id) => {
    const info = await (await fetch(`${id}.json`)).json();
    return { id, title: info.title || id, artist: info.artist || "", audio: info.audio, bpm: info.bpm, first: info.first, step: 60 / info.bpm, ones: info.ones || [info.first] };
  }));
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
  $("mark").onclick = mark;
  $("unmark").onclick = () => { localStorage.removeItem(marksKey(tracks[cur].id)); showMarks(); };
  $("copymarks").onclick = () => navigator.clipboard?.writeText(JSON.stringify({ track: tracks[cur].id, marks: getMarks(tracks[cur].id) }));
  document.addEventListener("keydown", (e) => { if (e.code === "KeyM") mark(); });
  const oldSelect = select;
  select = (i, p) => { oldSelect(i, p); showMarks(); };
  showMarks();
  requestAnimationFrame(frame);
})();
