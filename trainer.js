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
const activeOnes = (tr) => {
  const m = getMarks(tr.id);
  return m.length ? expandMarks(m, tr.step, audio.duration || 1e9) : tr.ones;
};
const shiftKey = (id) => `trainerShift:${id}`;
const calib = () => Number($("calib").value) / 1000; // в реальных секундах
const shift = () => Number(localStorage.getItem(shiftKey(tracks[cur].id)) || 0);
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
// считаем от ближайшей предыдущей «1»: после моста музыка сдвигается, и «1» встаёт в другое место
function countAt(tr, pos) {
  const ones = activeOnes(tr);
  let one = ones[0];
  for (const o of ones) { if (o <= pos + tr.step / 2) one = o; else break; }
  const n = Math.round((pos - one) / tr.step);
  return ((n % 8) + 8) % 8 + 1;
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
  $("shiftv").textContent = shift();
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
  const pos = audio.currentTime - calib() * rate - shift() * step;
  const playing = !audio.paused;
  const cnt = countAt(t, pos);
  if (playing && $("voice").checked && cnt !== lastCnt) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(String(cnt)), { lang: "ru-RU", rate: 2 }));
  lastCnt = playing ? cnt : 0;
    document.querySelectorAll("#count span").forEach((s) => {
    s.classList.toggle("on", playing && Number(s.dataset.n) === cnt);
  });
  if (audio.duration) {
    $("cur").textContent = fmt(audio.currentTime);
    $("dur").textContent = fmt(audio.duration);
    if (!seeking) $("seek").value = Math.round((audio.currentTime / audio.duration) * 1000);
  }
  requestAnimationFrame(frame);
}

let seeking = false;
let lastCnt = 0;

(async () => {
  buildCount();
  const ids = await (await fetch("tracks.json")).json();
  tracks = await Promise.all(ids.map(async (id) => {
    const info = await (await fetch(`${id}.json`)).json();
    return { id, title: info.title || id, artist: info.artist || "", audio: info.audio, bpm: info.bpm, first: info.first, step: 60 / info.bpm, ones: info.ones || [info.first] };
  }));
  const wanted = tracks.findIndex((t) => t.id === new URLSearchParams(location.search).get("track"));
  select(wanted >= 0 ? wanted : 0, false);

  $("calib").value = localStorage.getItem("rhythmCalib") || 0;
  const showCalib = () => ($("calibv").textContent = `${$("calib").value} мс`);
  $("calib").oninput = () => { localStorage.setItem("rhythmCalib", $("calib").value); showCalib(); };
  showCalib();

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
  const setShift = (d) => {
    localStorage.setItem(shiftKey(tracks[cur].id), shift() + d);
    $("shiftv").textContent = shift();
  };
  $("shiftm").onclick = () => setShift(-1);
  $("shiftp").onclick = () => setShift(1);
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target.tagName !== "INPUT") { e.preventDefault(); $("play").click(); }
  });
  const showMarks = () => ($("marks").textContent = getMarks(tracks[cur].id).length ? `меток: ${getMarks(tracks[cur].id).length}` : "авто");
  const mark = () => {
    if (audio.paused) return;
    const id = tracks[cur].id;
    const m = getMarks(id).filter((x) => Math.abs(x - audio.currentTime) > 0.3);
    m.push(Math.round((audio.currentTime - calib() * rate) * 1000) / 1000);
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
