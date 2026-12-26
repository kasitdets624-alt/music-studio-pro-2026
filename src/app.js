// Music Studio Pro 2026 — App Wiring (Suno Studio 2.0 + BandLab Studio + Ableton Note + Dolby Atmos UX)
import { STEMS_META, SpatialStudioController } from "./audio/spatial-studio.js";
import { calcBitrateKbps } from "./audio/wav-hires.js";
import { compose2026Song, exportSongJson, parsePrompt2026, regenerateStem } from "./composer/composer-2026.js";
import { GENRES_2026, GENRE_2026_LIST, INSTRUMENT_PRESETS, MOOD_MODIFIERS } from "./composer/genres-2026.js";
import { NOTE_NAMES } from "./composer/theory.js";
import { createDockViews } from "./ui/dock-views.js";
import { createTimelineView } from "./ui/timeline.js";

const STORAGE_KEY = "ms_pro_2026_library_v1";
const LAYOUT_ORDER = ["2.0", "binaural", "5.1", "7.1"];
const LAYOUT_LABEL = { "2.0": "2.0 M/S", binaural: "3D Atmos", "5.1": "5.1 Surr", "7.1": "7.1 Bed" };

const PROMPT_IDEAS = [
  "T-Pop 112 bpm อบอุ่น",
  "Dark Trap 808 ดาร์ก",
  "UK Garage 132 bpm",
  "Lo-Fi ชิล ไม่มีลีด",
  "Cinematic อลังการ",
];

const studio = new SpatialStudioController();
let currentSong = null;
let selectedGenreId = "modern-rnb-2026";
let selectedStemId = "lead";
let activeMoods = new Set();
let savedLibrary = [];
let sessionTakes = [];
let timelineView = null;
let dockViews = null;

const $ = (id) => document.getElementById(id);
const els = {
  shell: $("daw-shell"),
  sidebarToggle: $("sidebar-toggle"),
  songTitleInput: $("song-title-input"),
  statusPill: $("status-pill"),
  bitratePill: $("bitrate-pill"),
  rwBtn: $("rw-btn"),
  playBtn: $("play-btn"),
  stopBtn: $("stop-btn"),
  loopBtn: $("loop-btn"),
  barReadout: $("bar-readout"),
  timeReadout: $("time-readout"),
  bpmInput: $("bpm-input"),
  keySelect: $("key-select"),
  curSectionBadge: $("cur-section-badge"),
  curChordBadge: $("cur-chord-badge"),
  tbVuL: $("tb-vu-l"),
  tbVuR: $("tb-vu-r"),
  layoutQuickBtn: $("layout-quick-btn"),
  exportOpenBtn: $("export-open-btn"),
  loadBanner: $("load-banner"),
  loadText: $("load-text"),
  loadPct: $("load-pct"),
  loadBar: $("load-bar"),
  promptInput: $("prompt-input"),
  promptChips: $("prompt-chips"),
  genreCards: $("genre-cards"),
  moodChips: $("mood-chips"),
  seedInput: $("seed-input"),
  randSeedBtn: $("rand-seed-btn"),
  genBtn: $("gen-btn"),
  remixBtn: $("remix-btn"),
  stemStatus: $("stem-status"),
  saveProjBtn: $("save-proj-btn"),
  libraryList: $("library-list"),
  inspectorContent: $("inspector-content"),
  timelineRoot: $("timeline-root"),
  dockMixer: $("dock-mixer"),
  dockSpatial: $("dock-spatial"),
  dockEditor: $("dock-editor"),
  dockPads: $("dock-pads"),
  dockLoopPill: $("dock-loop-pill"),
  exportModal: $("export-modal"),
  exportCloseBtn: $("export-close-btn"),
  expLayout: $("exp-layout"),
  expBitdepth: $("exp-bitdepth"),
  expSpecSummary: $("exp-spec-summary"),
  expMasterBtn: $("exp-master-btn"),
  expStemSel: $("exp-stem-sel"),
  expStemBtn: $("exp-stem-btn"),
  expMidBtn: $("exp-mid-btn"),
  expJsonBtn: $("exp-json-btn"),
  expStatsBox: $("exp-stats-box"),
};

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function downloadBlob(blob, filename) {
  const a = document.createElement("a");
  const u = URL.createObjectURL(blob);
  a.href = u;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}

function loadSavedLibrary() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    savedLibrary = raw ? JSON.parse(raw) : [];
  } catch {
    savedLibrary = [];
  }
}

function persistSavedLibrary() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(savedLibrary.slice(0, 24)));
  } catch {}
}

function updateBitrateUI() {
  const bd = Number(els.expBitdepth.value) || 24;
  const lay = studio.settings.layout;
  const kbps = calcBitrateKbps(48000, bd, lay);
  const chCount = lay === "7.1" ? 8 : lay === "5.1" ? 6 : 2;
  els.bitratePill.textContent = `48 kHz · ${bd}-bit · ${LAYOUT_LABEL[lay]} · ${kbps.toLocaleString()} kbps`;
  els.layoutQuickBtn.textContent = LAYOUT_LABEL[lay];
  els.expLayout.value = lay;
  els.expSpecSummary.textContent = `48 kHz · ${bd}-bit · ${chCount} ch · ${kbps.toLocaleString()} kbps`;
}

function setTransportEnabled(enabled) {
  els.rwBtn.disabled = !enabled;
  els.playBtn.disabled = !enabled;
  els.stopBtn.disabled = !enabled;
  els.exportOpenBtn.disabled = !enabled;
}

function renderKeyOptions() {
  els.keySelect.innerHTML = "";
  const auto = document.createElement("option");
  auto.value = "";
  auto.textContent = "AUTO";
  els.keySelect.appendChild(auto);
  NOTE_NAMES.forEach((n, i) => {
    const o = document.createElement("option");
    o.value = String(i);
    o.textContent = n;
    els.keySelect.appendChild(o);
  });
}

function renderPromptChips() {
  els.promptChips.innerHTML = "";
  for (const txt of PROMPT_IDEAS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = txt;
    b.addEventListener("click", () => {
      els.promptInput.value = txt;
      generateAndLoad({ usePrompt: true });
    });
    els.promptChips.appendChild(b);
  }
}

function renderGenreCards() {
  els.genreCards.innerHTML = "";
  for (const g of GENRE_2026_LIST) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `g-card${g.id === selectedGenreId ? " active" : ""}`;
    b.dataset.genre = g.id;
    b.style.setProperty("--g-accent", g.accent || "#f97316");
    b.innerHTML = `<div class="g-card-top"><span class="g-dot"></span><span>${g.shortName || g.name}</span></div><div class="g-card-bpm">${g.bpm} BPM · ${NOTE_NAMES[g.keyRoot]} ${g.scale === "minor" ? "min" : "maj"}</div>`;
    b.addEventListener("click", () => {
      selectedGenreId = g.id;
      els.bpmInput.value = String(g.bpm);
      els.keySelect.value = "";
      renderGenreCards();
      generateAndLoad();
    });
    els.genreCards.appendChild(b);
  }
}

function renderMoodChips() {
  els.moodChips.innerHTML = "";
  for (const m of MOOD_MODIFIERS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `chip${activeMoods.has(m.id) ? " active" : ""}`;
    b.textContent = m.label;
    b.addEventListener("click", () => {
      if (activeMoods.has(m.id)) activeMoods.delete(m.id);
      else activeMoods.add(m.id);
      b.classList.toggle("active", activeMoods.has(m.id));
    });
    els.moodChips.appendChild(b);
  }
}

function switchSideTab(tabId) {
  for (const b of document.querySelectorAll(".side-tab")) {
    const on = b.dataset.side === tabId;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  }
  for (const p of document.querySelectorAll(".side-pane")) {
    p.classList.toggle("active", p.id === `side-${tabId}`);
  }
}

function switchDockTab(tabId) {
  for (const b of document.querySelectorAll(".dock-tab")) {
    const on = b.dataset.dock === tabId;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  }
  for (const p of document.querySelectorAll(".dock-pane")) {
    p.classList.toggle("active", p.id === `dock-${tabId}`);
  }
}

function renderLibrary() {
  els.libraryList.innerHTML = "";
  const all = [
    ...sessionTakes.slice(0, 6).map((x) => ({ ...x, isSession: true })),
    ...savedLibrary.map((x) => ({ ...x, isSession: false })),
  ];
  if (!all.length) {
    els.libraryList.innerHTML = `<div class="lib-meta">ยังไม่มีเทคที่บันทึก — กดแต่งเพลงเพื่อเพิ่มเทคอัตโนมัติ</div>`;
    return;
  }
  for (const item of all) {
    const card = document.createElement("div");
    card.className = `lib-item${currentSong && item.seed === currentSong.meta.seed && item.genreId === currentSong.meta.genreId ? " active" : ""}`;
    const title = document.createElement("div");
    title.className = "lib-title";
    title.textContent = `${item.isSession ? "⚡ " : "★ "}${item.title}`;
    const meta = document.createElement("div");
    meta.className = "lib-meta";
    meta.textContent = `${item.genreName} · ${item.bpm} BPM · ${item.keyName} · Seed ${item.seed}`;

    const acts = document.createElement("div");
    acts.className = "lib-acts";
    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "btn ghost small";
    loadBtn.textContent = "เปิดฟัง";
    loadBtn.addEventListener("click", () => {
      selectedGenreId = item.genreId;
      els.promptInput.value = item.prompt || "";
      els.bpmInput.value = String(item.bpm);
      els.keySelect.value = String(item.keyRoot);
      els.seedInput.value = String(item.seed);
      renderGenreCards();
      generateAndLoad();
    });
    acts.appendChild(loadBtn);
    if (!item.isSession) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn ghost small";
      delBtn.textContent = "ลบ";
      delBtn.addEventListener("click", () => {
        savedLibrary = savedLibrary.filter((x) => x.id !== item.id);
        persistSavedLibrary();
        renderLibrary();
      });
      acts.appendChild(delBtn);
    }
    card.append(title, meta, acts);
    els.libraryList.appendChild(card);
  }
}

function renderInspector() {
  const sm = STEMS_META.find((s) => s.id === selectedStemId) || STEMS_META[0];
  const ov = studio.settings.stemOverrides[sm.id] || {};
  const defSp = currentSong?.meta.spatialMap[sm.id] || { x: 0, y: 0, z: 0, wet: 0.3 };

  els.inspectorContent.innerHTML = "";
  const head = document.createElement("div");
  head.className = "insp-head";
  head.style.setProperty("--stem-color", sm.color);
  head.innerHTML = `<span style="font-size:1.3rem">${sm.icon}</span><div><strong>${sm.label}</strong><small>${sm.desc}</small></div>`;
  els.inspectorContent.appendChild(head);

  // Real SF3 Instrument Preset Swapper (keys, guitar, pads->strings)
  const presetKind = sm.id === "keys" ? "keys" : sm.id === "guitar" ? "guitar" : sm.id === "pads" ? "strings" : null;
  if (presetKind && currentSong) {
    const blk = document.createElement("label");
    blk.className = "field-blk";
    const lbl = document.createElement("span");
    lbl.className = "blk-lbl";
    lbl.textContent = "เปลี่ยนเสียงเครื่องดนตรีจริง (SF3 Preset)";
    const sel = document.createElement("select");
    const curProg = presetKind === "keys" ? currentSong.meta.keysProg : presetKind === "guitar" ? currentSong.meta.guitarProg : currentSong.meta.stringsProg;
    for (const pr of INSTRUMENT_PRESETS[presetKind]) {
      const o = document.createElement("option");
      o.value = String(pr.prog);
      o.textContent = pr.label;
      if (pr.prog === curProg) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", async () => {
      const prog = Number(sel.value);
      const ovKey = presetKind === "keys" ? "keysProg" : presetKind === "guitar" ? "guitarProg" : "stringsProg";
      await reloadWithOverrides({ [ovKey]: prog });
    });
    blk.append(lbl, sel);
    els.inspectorContent.appendChild(blk);
  }

  // 3-Band EQ (Zero-Glitch Live AudioParam!)
  const mkSlider = (label, min, max, val, unit, onInput, fmt = (v) => `${v}${unit}`) => {
    const l = document.createElement("label");
    l.className = "insp-sl";
    const sp = document.createElement("span");
    const n = document.createTextNode(label);
    const st = document.createElement("strong");
    st.textContent = fmt(val);
    sp.append(n, st);
    const inp = document.createElement("input");
    inp.type = "range";
    inp.min = String(min);
    inp.max = String(max);
    inp.value = String(val);
    inp.addEventListener("input", () => {
      const v = Number(inp.value);
      st.textContent = fmt(v);
      onInput(v);
    });
    l.append(sp, inp);
    return l;
  };

  els.inspectorContent.appendChild(mkSlider("Low EQ (180 Hz)", -12, 12, ov.eqLow ?? 0, " dB", (v) => studio.updateStemOverride(sm.id, { eqLow: v })));
  els.inspectorContent.appendChild(mkSlider("Mid EQ (1.2 kHz)", -12, 12, ov.eqMid ?? 0, " dB", (v) => studio.updateStemOverride(sm.id, { eqMid: v })));
  els.inspectorContent.appendChild(mkSlider("Air EQ (6.5 kHz)", -12, 12, ov.eqHigh ?? 0, " dB", (v) => studio.updateStemOverride(sm.id, { eqHigh: v })));
  els.inspectorContent.appendChild(mkSlider("Reverb Send", 0, 100, Math.round((ov.wet ?? defSp.wet ?? 0.3) * 100), "%", (v) => studio.updateStemOverride(sm.id, { wet: v / 100 })));

  // 3D Position sliders
  const posLbl = document.createElement("div");
  posLbl.className = "blk-lbl";
  posLbl.textContent = "ตำแหน่ง 3D Atmos (X / Y / Z)";
  els.inspectorContent.appendChild(posLbl);
  els.inspectorContent.appendChild(mkSlider("X (ซ้าย ↔ ขวา)", -28, 28, Math.round((ov.x ?? defSp.x) * 10), "", (v) => {
    studio.updateStemOverride(sm.id, { x: v / 10 });
    dockViews?.syncMixerControls();
  }, (v) => `${(v / 10).toFixed(1)} m`));
  els.inspectorContent.appendChild(mkSlider("Z (หน้า ↔ หลัง)", -28, 28, Math.round((ov.z ?? defSp.z) * 10), "", (v) => {
    studio.updateStemOverride(sm.id, { z: v / 10 });
  }, (v) => `${(v / 10).toFixed(1)} m`));

  if (["drums", "lead", "keys", "guitar", "pads"].includes(sm.id)) {
    const kind = sm.id === "drums" ? "drums" : sm.id === "lead" ? "lead" : "chords";
    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "btn ghost full small";
    rmBtn.textContent = `↻ สุ่มลาย ${sm.short} ใหม่ (Remix Stem)`;
    rmBtn.addEventListener("click", () => handleRemixStem(kind));
    els.inspectorContent.appendChild(rmBtn);
  }

  const soloExpBtn = document.createElement("button");
  soloExpBtn.type = "button";
  soloExpBtn.className = "btn primary full small";
  soloExpBtn.textContent = `⬇ Export แทร็ก ${sm.short} (.WAV)`;
  soloExpBtn.disabled = !studio.workerReady;
  soloExpBtn.addEventListener("click", async () => {
    els.expStemSel.value = sm.id;
    els.exportModal.classList.remove("hidden");
  });
  els.inspectorContent.appendChild(soloExpBtn);
}

async function applyLoadedSong(song, { preserveOverrides = false } = {}) {
  currentSong = song;
  const m = song.meta;
  els.songTitleInput.value = m.title;
  els.curSectionBadge.textContent = m.sections[0]?.shortLabel || "Intro";
  els.curChordBadge.textContent = m.chords[0]?.symbol || "-";
  els.timeReadout.textContent = `0:00 / ${fmtTime(m.durationSec)}`;

  if (!preserveOverrides) {
    sessionTakes.unshift({
      id: `${m.genreId}-${m.seed}-${Date.now()}`,
      title: m.title,
      prompt: m.prompt,
      genreId: m.genreId,
      genreName: m.genreName,
      keyRoot: m.keyRoot,
      keyName: m.keyName,
      bpm: m.bpm,
      seed: m.seed,
    });
    sessionTakes = sessionTakes.slice(0, 8);
  }

  renderLibrary();
  renderInspector();
  timelineView?.setSong(song);
  dockViews?.setSong(song);

  if (studio.workerReady) {
    setTransportEnabled(false);
    await studio.loadSong(song, (txt) => { els.stemStatus.textContent = txt; }, { preserveOverrides });
    timelineView?.redraw();
    setTransportEnabled(true);
  }
}

async function generateAndLoad({ usePrompt = false } = {}) {
  const prompt = els.promptInput.value.trim();
  if (usePrompt && prompt) {
    const parsed = parsePrompt2026(prompt);
    selectedGenreId = parsed.genreId;
    els.bpmInput.value = String(parsed.bpmOverride || GENRES_2026[selectedGenreId].bpm);
    for (const pm of parsed.moods) activeMoods.add(pm);
    renderGenreCards();
    renderMoodChips();
  }

  const keyRaw = els.keySelect.value;
  const keyRoot = keyRaw === "" ? null : Number(keyRaw);
  const bpm = Number(els.bpmInput.value) || GENRES_2026[selectedGenreId].bpm;
  const seed = Number(els.seedInput.value) || 2026;

  const song = compose2026Song({
    prompt,
    genreId: selectedGenreId,
    keyRoot,
    bpm,
    seed,
    overrides: { moods: [...activeMoods], noLead: activeMoods.has("instrumental") },
  });
  await applyLoadedSong(song);
}

async function reloadWithOverrides(patch) {
  if (!currentSong) return;
  const m = currentSong.meta;
  const song = compose2026Song({
    prompt: m.prompt,
    genreId: m.genreId,
    keyRoot: m.keyRoot,
    bpm: m.bpm,
    seed: m.seed,
    overrides: {
      keysProg: m.keysProg,
      guitarProg: m.guitarProg,
      stringsProg: m.stringsProg,
      moods: m.moods,
      noLead: m.noLead,
      noArp: m.noArp,
      drumSeed: m.drumSeed,
      leadSeed: m.leadSeed,
      chordSeed: m.chordSeed,
      ...patch,
    },
  });
  await applyLoadedSong(song, { preserveOverrides: true });
}

async function handleRemixStem(kind) {
  if (!currentSong) return;
  const next = regenerateStem(currentSong, kind);
  els.stemStatus.textContent = `กำลังรีมิกซ์เฉพาะ ${kind}...`;
  await applyLoadedSong(next, { preserveOverrides: true });
}

function handleSelectStem(stemId) {
  selectedStemId = stemId;
  timelineView?.syncSelected();
  timelineView?.redraw();
  dockViews?.syncMixerControls();
  renderInspector();
}

function loopUi() {
  if (currentSong) {
    const t = studio.getCurrentTime();
    const dur = currentSong.meta.durationSec;
    const secPerBar = currentSong.meta.secPerBar || 2.4;
    const barIdx = Math.min(currentSong.meta.totalBars, Math.floor(t / secPerBar) + 1);
    const beatIdx = Math.min(4, Math.floor(((t % secPerBar) / secPerBar) * 4) + 1);

    els.barReadout.textContent = `${String(barIdx).padStart(2, "0")}:${beatIdx}`;
    els.timeReadout.textContent = `${fmtTime(t)} / ${fmtTime(dur)}`;
    els.playBtn.textContent = studio.playing ? "❚❚ พัก" : "▶ เล่น";
    els.playBtn.classList.toggle("playing", studio.playing);

    let curSec = currentSong.meta.sections[0];
    for (const s of currentSong.meta.sections) if (t >= s.startSec) curSec = s;
    if (curSec) els.curSectionBadge.textContent = curSec.shortLabel || curSec.label;

    let curCh = currentSong.meta.chords[0];
    for (const c of currentSong.meta.chords) if (t >= c.startSec) curCh = c;
    if (curCh) els.curChordBadge.textContent = curCh.symbol;

    const levels = studio.getStemLevels();
    const mm = studio.getMasterMeters();
    els.tbVuL.style.height = `${Math.round(mm.left * 100)}%`;
    els.tbVuR.style.height = `${Math.round(mm.right * 100)}%`;

    timelineView?.updateFrame(t, levels);
    dockViews?.updateMeters(t, levels, mm);
  }
  requestAnimationFrame(loopUi);
}

async function boot() {
  loadSavedLibrary();
  renderKeyOptions();
  renderPromptChips();
  renderGenreCards();
  renderMoodChips();

  // Populate Export Solo Stem Dropdown
  els.expStemSel.innerHTML = "";
  for (const sm of STEMS_META) {
    const o = document.createElement("option");
    o.value = sm.id;
    o.textContent = `${sm.icon} ${sm.label}`;
    els.expStemSel.appendChild(o);
  }

  timelineView = createTimelineView({
    rootEl: els.timelineRoot,
    studio,
    getSelectedStem: () => selectedStemId,
    onSelectStem: handleSelectStem,
    onSeek: (sec) => studio.seek(sec),
    onSectionLoop: (sec) => {
      if (studio.loopRegion && studio.loopRegion.sectionId === sec.id) {
        studio.setLoopRegion(null);
        els.dockLoopPill.classList.add("hidden");
      } else {
        studio.setLoopRegion({ sectionId: sec.id, startSec: sec.startSec, endSec: sec.endSec });
        els.dockLoopPill.textContent = `Loop: ${sec.shortLabel}`;
        els.dockLoopPill.classList.remove("hidden");
        studio.seek(sec.startSec);
      }
    },
  });

  dockViews = createDockViews({
    mixerEl: els.dockMixer,
    spatialEl: els.dockSpatial,
    editorEl: els.dockEditor,
    padsEl: els.dockPads,
    studio,
    getSong: () => currentSong,
    getSelectedStem: () => selectedStemId,
    onSelectStem: handleSelectStem,
    onLayoutChange: (lay) => {
      studio.updateSetting("layout", lay);
      updateBitrateUI();
    },
    onMixerSync: () => timelineView?.syncControls(),
    onRemixStem: handleRemixStem,
    onSongDataMutated: () => timelineView?.redraw(),
  });

  updateBitrateUI();

  // Sidebar & Dock Tab Listeners
  for (const b of document.querySelectorAll(".side-tab")) {
    b.addEventListener("click", () => switchSideTab(b.dataset.side));
  }
  for (const b of document.querySelectorAll(".dock-tab")) {
    b.addEventListener("click", () => switchDockTab(b.dataset.dock));
  }
  els.sidebarToggle.addEventListener("click", () => {
    els.shell.classList.toggle("sidebar-closed");
    setTimeout(() => timelineView?.redraw(), 50);
  });

  // Transport Listeners
  els.rwBtn.addEventListener("click", () => studio.seek(studio.loopRegion ? studio.loopRegion.startSec : 0));
  els.playBtn.addEventListener("click", async () => {
    if (studio.playing) studio.pause();
    else await studio.play();
  });
  els.stopBtn.addEventListener("click", () => studio.stop());
  els.loopBtn.addEventListener("click", () => {
    studio.loop = !studio.loop;
    els.loopBtn.classList.toggle("on", studio.loop);
  });
  els.layoutQuickBtn.addEventListener("click", () => {
    const idx = LAYOUT_ORDER.indexOf(studio.settings.layout);
    const next = LAYOUT_ORDER[(idx + 1) % LAYOUT_ORDER.length];
    studio.updateSetting("layout", next);
    dockViews?.syncSpatialControls();
    updateBitrateUI();
  });

  // Song generation listeners
  els.genBtn.addEventListener("click", () => generateAndLoad({ usePrompt: true }));
  els.remixBtn.addEventListener("click", () => {
    els.seedInput.value = String(Math.floor(1000 + Math.random() * 90000));
    generateAndLoad();
  });
  els.promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      generateAndLoad({ usePrompt: true });
    }
  });
  els.randSeedBtn.addEventListener("click", () => {
    els.seedInput.value = String(Math.floor(1000 + Math.random() * 90000));
    generateAndLoad();
  });
  els.bpmInput.addEventListener("change", () => generateAndLoad());
  els.keySelect.addEventListener("change", () => generateAndLoad());
  els.songTitleInput.addEventListener("change", () => {
    if (currentSong) currentSong.meta.title = els.songTitleInput.value.trim() || currentSong.meta.title;
  });

  els.saveProjBtn.addEventListener("click", () => {
    if (!currentSong) return;
    const m = currentSong.meta;
    savedLibrary.unshift({
      id: `saved-${Date.now()}`,
      title: m.title,
      prompt: m.prompt,
      genreId: m.genreId,
      genreName: m.genreName,
      keyRoot: m.keyRoot,
      keyName: m.keyName,
      bpm: m.bpm,
      seed: m.seed,
    });
    persistSavedLibrary();
    renderLibrary();
  });

  // Export Modal
  els.exportOpenBtn.addEventListener("click", () => {
    updateBitrateUI();
    els.exportModal.classList.remove("hidden");
  });
  els.exportCloseBtn.addEventListener("click", () => els.exportModal.classList.add("hidden"));
  els.exportModal.addEventListener("click", (e) => {
    if (e.target === els.exportModal) els.exportModal.classList.add("hidden");
  });
  els.expLayout.addEventListener("change", () => {
    studio.updateSetting("layout", els.expLayout.value);
    dockViews?.syncSpatialControls();
    updateBitrateUI();
  });
  els.expBitdepth.addEventListener("change", () => {
    studio.settings.bitDepth = Number(els.expBitdepth.value) || 24;
    updateBitrateUI();
  });

  const runWavExport = async (soloStemId = null) => {
    if (!currentSong || !studio.workerReady) return;
    const btn = soloStemId ? els.expStemBtn : els.expMasterBtn;
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "กำลังเรนเดอร์ 48 kHz...";
    try {
      const bitDepth = Number(els.expBitdepth.value) || 24;
      const layout = els.expLayout.value;
      const r = await studio.renderExportWav({ layout, bitDepth, soloStemId });
      els.expStatsBox.classList.remove("hidden");
      els.expStatsBox.textContent = `${soloStemId ? `[STEM: ${soloStemId.toUpperCase()}] ` : ""}${r.spec.channels}ch · 48kHz/${bitDepth}-bit · ${r.stats.lufs} LUFS · TP ${r.stats.truePeakDb} dBTP · Corr ${r.stats.stereoCorr} · LowMono ${r.stats.lowEndCorr}`;
      const suffix = soloStemId ? `-stem-${soloStemId}` : "";
      downloadBlob(r.blob, `${currentSong.meta.genreId}${suffix}-${layout}-${bitDepth}bit-48k.wav`);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  };

  els.expMasterBtn.addEventListener("click", () => runWavExport(null));
  els.expStemBtn.addEventListener("click", () => runWavExport(els.expStemSel.value));
  els.expMidBtn.addEventListener("click", () => {
    if (!currentSong) return;
    downloadBlob(new Blob([currentSong.midiBytes], { type: "audio/midi" }), `${currentSong.meta.genreId}.mid`);
  });
  els.expJsonBtn.addEventListener("click", () => {
    if (!currentSong) return;
    downloadBlob(new Blob([exportSongJson(currentSong)], { type: "application/json" }), `${currentSong.meta.genreId}-project.json`);
  });

  // Global keyboard shortcuts (Space = Play/Pause, Pads Q-F / 1-8 / Z-M)
  window.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.code === "Space" && studio.workerReady) {
      e.preventDefault();
      if (studio.playing) studio.pause();
      else studio.play();
      return;
    }
    if (e.key === "Escape") {
      els.exportModal.classList.add("hidden");
      return;
    }
    dockViews?.triggerKeyboardShortcut(e.key.toLowerCase());
  });

  // Debug / Automated QA Hook
  window.__pro2026 = {
    studio,
    getSong: () => currentSong,
    generateAndLoad,
    setDockTab: switchDockTab,
    setSideTab: switchSideTab,
    selectStem: handleSelectStem,
    openExport: () => els.exportModal.classList.remove("hidden"),
    closeExport: () => els.exportModal.classList.add("hidden"),
  };

  await generateAndLoad();

  try {
    await studio.init(({ pct, text }) => {
      els.loadText.textContent = text;
      els.loadPct.textContent = `${pct}%`;
      els.loadBar.style.width = `${pct}%`;
    });
    await studio.loadSong(currentSong, (txt) => { els.stemStatus.textContent = txt; });
    timelineView?.redraw();
    renderInspector();
    setTransportEnabled(true);
    els.statusPill.className = "pill ok";
    els.statusPill.textContent = "พร้อมใช้งาน 48 kHz · 3 SF3 Stems";
    setTimeout(() => els.loadBanner.classList.add("hidden"), 500);
    loopUi();
  } catch (err) {
    console.error(err);
    els.statusPill.className = "pill err";
    els.statusPill.textContent = `ผิดพลาด: ${err.message}`;
  }
}

boot();
