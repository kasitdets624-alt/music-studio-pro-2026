// Music Studio Pro 2026 — Full Pro DAW Wiring
// Vocals/Mic/Auto-Tune/Hum-to-Melody · SF3 Realism/Thai Instruments/Amp IR/Groove · Arranger/Automation/Undo-Redo · Parametric EQ/FX Rack/Buses/Mastering/Ref A-B · Web MIDI/Live Rec/MP3/FLAC/ZIP/Video

import {
  canvasToJpegBytes,
  createStemsZip,
  drawStudioCoverArt,
  encodeFlacLossless,
  encodeMp3WithId3,
} from "./audio/encoders.js";
import { GUITAR_CAB_PRESETS, MASTERING_PRESETS } from "./audio/fx-rack.js";
import { MidiInputController, quantizeTime } from "./audio/midi-input.js";
import { STEMS_META, SpatialStudioController } from "./audio/spatial-studio.js";
import { exportVisualizerVideo } from "./audio/video-exporter.js";
import { calcBitrateKbps, encodeWaveExtensible } from "./audio/wav-hires.js";
import { compose2026Song, exportSongJson, parsePrompt2026, regenerateStem } from "./composer/composer-2026.js";
import { GENRES_2026, GENRE_2026_LIST, INSTRUMENT_PRESETS, MOOD_MODIFIERS } from "./composer/genres-2026.js";
import { NOTE_NAMES } from "./composer/theory.js";
import { createHistoryStack } from "./state/history.js";
import { createDockViews } from "./ui/dock-views.js";
import { createFxEqView, createVocalSampleView } from "./ui/studio-panels.js";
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
const history = createHistoryStack(40);
let currentSong = null;
let selectedGenreId = "modern-rnb-2026";
let selectedStemId = "lead";
let activeMoods = new Set();
let savedLibrary = [];
let sessionTakes = [];
let timelineView = null;
let dockViews = null;
let fxEqView = null;
let vocalSampleView = null;
let midiController = null;
let liveRecArmed = false;
const liveRecConfig = { quantize: 0.85, gridDiv: 4 };
let customCoverImg = null;
let coverVariantSeed = 0;

const $ = (id) => document.getElementById(id);
const els = {
  shell: $("daw-shell"),
  sidebarToggle: $("sidebar-toggle"),
  songTitleInput: $("song-title-input"),
  statusPill: $("status-pill"),
  bitratePill: $("bitrate-pill"),
  undoBtn: $("undo-btn"),
  redoBtn: $("redo-btn"),
  rwBtn: $("rw-btn"),
  playBtn: $("play-btn"),
  recBtn: $("rec-btn"),
  stopBtn: $("stop-btn"),
  loopBtn: $("loop-btn"),
  metroBtn: $("metro-btn"),
  barReadout: $("bar-readout"),
  timeReadout: $("time-readout"),
  bpmInput: $("bpm-input"),
  timeSigSelect: $("timesig-select"),
  keySelect: $("key-select"),
  curSectionBadge: $("cur-section-badge"),
  curChordBadge: $("cur-chord-badge"),
  tbVuL: $("tb-vu-l"),
  tbVuR: $("tb-vu-r"),
  refAbTopBtn: $("ref-ab-top-btn"),
  testSoundBtn: $("test-sound-btn"),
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
  dockFxEq: $("dock-fxeq"),
  dockVocal: $("dock-vocal"),
  dockSpatial: $("dock-spatial"),
  dockEditor: $("dock-editor"),
  dockPads: $("dock-pads"),
  dockLoopPill: $("dock-loop-pill"),
  exportModal: $("export-modal"),
  exportCloseBtn: $("export-close-btn"),
  expCoverCanvas: $("exp-cover-canvas"),
  expCoverFile: $("exp-cover-file"),
  expCoverUploadBtn: $("exp-cover-upload-btn"),
  expCoverGenBtn: $("exp-cover-gen-btn"),
  expMetaTitle: $("exp-meta-title"),
  expMetaArtist: $("exp-meta-artist"),
  expMetaAlbum: $("exp-meta-album"),
  expMetaYear: $("exp-meta-year"),
  expLayout: $("exp-layout"),
  expMasterPreset: $("exp-master-preset"),
  expBitdepth: $("exp-bitdepth"),
  expVidAspect: $("exp-vid-aspect"),
  expVidDur: $("exp-vid-dur"),
  expSpecSummary: $("exp-spec-summary"),
  expMasterBtn: $("exp-master-btn"),
  expMp3Btn: $("exp-mp3-btn"),
  expFlacBtn: $("exp-flac-btn"),
  expStemSel: $("exp-stem-sel"),
  expStemBtn: $("exp-stem-btn"),
  expZipBtn: $("exp-zip-btn"),
  expVidBtn: $("exp-vid-btn"),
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

/* ================= UNDO / REDO SNAPSHOTS ================= */
function captureSnapshot() {
  if (!currentSong) return null;
  return {
    meta: structuredClone(currentSong.meta),
    drums: structuredClone(currentSong.drums),
    kickTimes: currentSong.kickTimes.slice(),
    bass: structuredClone(currentSong.bass),
    lead: structuredClone(currentSong.lead),
    pads: structuredClone(currentSong.pads),
    arp: structuredClone(currentSong.arp),
    fx: structuredClone(currentSong.fx),
    automation: structuredClone(currentSong.automation || {}),
    studioSettings: {
      masterPreset: studio.settings.masterPreset,
      guitarCab: studio.settings.guitarCab,
      acousticDrumBlend: studio.settings.acousticDrumBlend,
      buses: structuredClone(studio.settings.buses),
      stemOverrides: structuredClone(studio.settings.stemOverrides),
    },
  };
}

function syncUndoRedoButtons() {
  const m = history.getMeta();
  els.undoBtn.disabled = !m.canUndo;
  els.redoBtn.disabled = !m.canRedo;
  els.undoBtn.title = m.canUndo ? `เลิกทำ: ${m.undoLabel} (Ctrl+Z)` : "เลิกทำ (Ctrl+Z)";
  els.redoBtn.title = m.canRedo ? `ทำซ้ำ: ${m.redoLabel} (Ctrl+Shift+Z)` : "ทำซ้ำ (Ctrl+Shift+Z)";
}

function pushHistory(label = "Edit") {
  const snap = captureSnapshot();
  if (snap) history.push(snap, label);
  syncUndoRedoButtons();
}

async function restoreSnapshot(snap) {
  if (!snap || !currentSong) return;
  const needSf3Reload =
    snap.meta.genreId !== currentSong.meta.genreId ||
    snap.meta.bpm !== currentSong.meta.bpm ||
    snap.meta.keyRoot !== currentSong.meta.keyRoot ||
    snap.meta.timeSignature !== currentSong.meta.timeSignature ||
    snap.meta.totalBars !== currentSong.meta.totalBars ||
    snap.meta.keysProg !== currentSong.meta.keysProg ||
    snap.meta.guitarProg !== currentSong.meta.guitarProg ||
    snap.meta.stringsProg !== currentSong.meta.stringsProg ||
    snap.meta.keyModulation !== currentSong.meta.keyModulation ||
    snap.meta.dropSilence !== currentSong.meta.dropSilence ||
    snap.meta.tempoRamp !== currentSong.meta.tempoRamp ||
    snap.meta.grooveFeel !== currentSong.meta.grooveFeel ||
    JSON.stringify(snap.meta.sectionTemplates || []) !== JSON.stringify(currentSong.meta.sectionTemplates || []) ||
    JSON.stringify(snap.meta.customChords || null) !== JSON.stringify(currentSong.meta.customChords || null);

  Object.assign(studio.settings, {
    masterPreset: snap.studioSettings.masterPreset,
    guitarCab: snap.studioSettings.guitarCab,
    acousticDrumBlend: snap.studioSettings.acousticDrumBlend,
    buses: structuredClone(snap.studioSettings.buses),
    stemOverrides: structuredClone(snap.studioSettings.stemOverrides),
  });

  if (needSf3Reload) {
    const rebuilt = compose2026Song({
      prompt: snap.meta.prompt,
      genreId: snap.meta.genreId,
      keyRoot: snap.meta.keyRoot,
      bpm: snap.meta.bpm,
      seed: snap.meta.seed,
      overrides: {
        keysProg: snap.meta.keysProg,
        guitarProg: snap.meta.guitarProg,
        stringsProg: snap.meta.stringsProg,
        moods: snap.meta.moods,
        noLead: snap.meta.noLead,
        noArp: snap.meta.noArp,
        timeSignature: snap.meta.timeSignature,
        dropSilence: snap.meta.dropSilence,
        keyModulation: snap.meta.keyModulation,
        tempoRamp: snap.meta.tempoRamp,
        grooveFeel: snap.meta.grooveFeel,
        sections: snap.meta.sectionTemplates,
        customChords: snap.meta.customChords,
        automation: snap.automation,
        drumSeed: snap.meta.drumSeed,
        leadSeed: snap.meta.leadSeed,
        chordSeed: snap.meta.chordSeed,
      },
    });
    rebuilt.drums = structuredClone(snap.drums);
    rebuilt.kickTimes = snap.kickTimes.slice();
    rebuilt.bass = structuredClone(snap.bass);
    rebuilt.lead = structuredClone(snap.lead);
    rebuilt.automation = structuredClone(snap.automation);
    await applyLoadedSong(rebuilt, { preserveOverrides: true, skipHistory: true });
  } else {
    currentSong.meta = structuredClone(snap.meta);
    currentSong.drums = structuredClone(snap.drums);
    currentSong.kickTimes = snap.kickTimes.slice();
    currentSong.bass = structuredClone(snap.bass);
    currentSong.lead = structuredClone(snap.lead);
    currentSong.pads = structuredClone(snap.pads);
    currentSong.arp = structuredClone(snap.arp);
    currentSong.fx = structuredClone(snap.fx);
    currentSong.automation = structuredClone(snap.automation);
    await studio.hotReloadEvents();
    timelineView?.setSong(currentSong);
    dockViews?.setSong(currentSong);
    fxEqView?.render();
    vocalSampleView?.render();
    renderInspector();
  }
  els.timeSigSelect.value = currentSong.meta.timeSignature || "4/4";
  els.bpmInput.value = String(currentSong.meta.bpm);
  dockViews?.syncMasterPreset(studio.settings.masterPreset);
  updateBitrateUI();
  syncUndoRedoButtons();
}

function getReleaseMetadata() {
  const m = currentSong?.meta || {};
  return {
    title: els.expMetaTitle.value.trim() || m.title || "Music Studio Pro 2026",
    artist: els.expMetaArtist.value.trim() || "Music Studio Pro 2026",
    album: els.expMetaAlbum.value.trim() || "2026 Studio Sessions",
    year: els.expMetaYear.value || "2026",
    genre: m.genreName || "Electronic",
    bpm: m.bpm || 112,
    key: m.keyName || "A Major",
    accent: ["#f97316", "#ec4899", "#38bdf8", "#10b981", "#a855f7"][coverVariantSeed % 5] || m.genreAccent || "#f97316",
  };
}

function refreshCoverPreview() {
  if (!els.expCoverCanvas) return;
  drawStudioCoverArt(els.expCoverCanvas, getReleaseMetadata(), customCoverImg);
}

function updateBitrateUI() {
  const bd = Number(els.expBitdepth.value) || 24;
  const lay = studio.settings.layout;
  const mp = MASTERING_PRESETS[studio.settings.masterPreset] || MASTERING_PRESETS.spotify;
  const kbps = calcBitrateKbps(48000, bd, lay);
  const chCount = lay === "7.1" ? 8 : lay === "5.1" ? 6 : 2;
  els.bitratePill.textContent = `48 kHz · ${bd}-bit · ${LAYOUT_LABEL[lay]} · ${mp.short}`;
  els.layoutQuickBtn.textContent = LAYOUT_LABEL[lay];
  els.expLayout.value = lay;
  els.expMasterPreset.value = mp.id;
  els.expSpecSummary.textContent = `48 kHz · ${bd}-bit · ${chCount} ch · ${kbps.toLocaleString()} kbps · ${mp.label}`;
}

function setTransportEnabled(enabled, { allowExport = studio.workerReady } = {}) {
  els.rwBtn.disabled = !enabled;
  els.playBtn.disabled = !enabled;
  els.recBtn.disabled = !enabled;
  els.stopBtn.disabled = !enabled;
  els.exportOpenBtn.disabled = !Boolean(enabled && allowExport);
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
  if (tabId === "fxeq") fxEqView?.render();
  if (tabId === "vocal") vocalSampleView?.render();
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
    loadBtn.addEventListener("click", async () => {
      selectedGenreId = item.genreId;
      els.promptInput.value = item.prompt || "";
      els.bpmInput.value = String(item.bpm);
      els.keySelect.value = String(item.keyRoot);
      els.seedInput.value = String(item.seed);
      renderGenreCards();
      await generateAndLoad();
      await studio.play(0);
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

  // Real SF3 Instrument Preset Swapper (including Thai/Cultural instruments!)
  const presetKind = sm.id === "keys" ? "keys" : sm.id === "guitar" ? "guitar" : sm.id === "pads" ? "strings" : null;
  if (presetKind && currentSong) {
    const blk = document.createElement("label");
    blk.className = "field-blk";
    const lbl = document.createElement("span");
    lbl.className = "blk-lbl";
    lbl.textContent = "เปลี่ยนเสียงเครื่องดนตรีจริง (SF3 / เครื่องดนตรีไทย)";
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
      await reloadWithOverrides({ [ovKey]: prog }, `Change ${sm.short} Preset`);
    });
    blk.append(lbl, sel);
    els.inspectorContent.appendChild(blk);
  }

  // Guitar Amp & Cab IR Quick Selector right in Inspector too
  if (sm.id === "guitar") {
    const blk = document.createElement("label");
    blk.className = "field-blk";
    const lbl = document.createElement("span");
    lbl.className = "blk-lbl";
    lbl.textContent = "Guitar Amp & Cabinet IR";
    const sel = document.createElement("select");
    for (const p of GUITAR_CAB_PRESETS) {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.label;
      if (studio.settings.guitarCab === p.id) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => {
      studio.updateSetting("guitarCab", sel.value);
      fxEqView?.render();
      pushHistory("Guitar Cab IR");
    });
    blk.append(lbl, sel);
    els.inspectorContent.appendChild(blk);
  }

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

  const bands = studio.getStemEqBands(sm.id);
  els.inspectorContent.appendChild(mkSlider("Low EQ (180 Hz)", -12, 12, Math.round(bands[1].gain), " dB", (v) => { studio.updateStemOverride(sm.id, { eqLow: v }); fxEqView?.render(); }));
  els.inspectorContent.appendChild(mkSlider("Mid EQ (850 Hz)", -12, 12, Math.round(bands[2].gain), " dB", (v) => { studio.updateStemOverride(sm.id, { eqMid: v }); fxEqView?.render(); }));
  els.inspectorContent.appendChild(mkSlider("Air EQ (7.2 kHz)", -12, 12, Math.round(bands[4].gain), " dB", (v) => { studio.updateStemOverride(sm.id, { eqHigh: v }); fxEqView?.render(); }));
  els.inspectorContent.appendChild(mkSlider("Reverb Send", 0, 100, Math.round((ov.wet ?? defSp.wet ?? 0.3) * 100), "%", (v) => studio.updateStemOverride(sm.id, { wet: v / 100 })));

  const openFxBtn = document.createElement("button");
  openFxBtn.type = "button";
  openFxBtn.className = "btn ghost full small";
  openFxBtn.textContent = "🎛 เปิด Visual Parametric EQ & FX Rack";
  openFxBtn.addEventListener("click", () => switchDockTab("fxeq"));
  els.inspectorContent.appendChild(openFxBtn);

  const posLbl = document.createElement("div");
  posLbl.className = "blk-lbl";
  posLbl.textContent = "ตำแหน่ง 3D Atmos (X / Z)";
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
  soloExpBtn.addEventListener("click", () => {
    els.expStemSel.value = sm.id;
    refreshCoverPreview();
    els.exportModal.classList.remove("hidden");
  });
  els.inspectorContent.appendChild(soloExpBtn);
}

async function applyLoadedSong(song, { preserveOverrides = false, skipHistory = false, historyLabel = "Generate Song" } = {}) {
  currentSong = song;
  const m = song.meta;
  els.songTitleInput.value = m.title;
  els.expMetaTitle.value = m.title;
  els.timeSigSelect.value = m.timeSignature || "4/4";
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

  if (!skipHistory) {
    if (!history.canUndo() && history.getMeta().depth === 0 && !preserveOverrides) {
      history.init(captureSnapshot(), historyLabel);
    } else {
      pushHistory(historyLabel);
    }
    syncUndoRedoButtons();
  }

  renderLibrary();
  renderInspector();
  timelineView?.setSong(song);
  dockViews?.setSong(song);
  fxEqView?.render();
  vocalSampleView?.render();
  refreshCoverPreview();

  if (studio.workerReady) {
    setTransportEnabled(false, { allowExport: false });
    try {
      await studio.loadSong(song, (txt) => { els.stemStatus.textContent = txt; }, { preserveOverrides });
      studio.reprocessVocalAutoTune();
      studio._rebuildVocalTimelinePeaks();
      studio._rebuildSampleTimelinePeaks();
      timelineView?.redraw();
    } finally {
      setTransportEnabled(true, { allowExport: studio.workerReady });
    }
  } else {
    await studio.loadSong(song, (txt) => { els.stemStatus.textContent = txt; }, { preserveOverrides });
    setTransportEnabled(true, { allowExport: false });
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
  const timeSignature = els.timeSigSelect.value || "4/4";

  const song = compose2026Song({
    prompt,
    genreId: selectedGenreId,
    keyRoot,
    bpm,
    seed,
    overrides: {
      moods: [...activeMoods],
      noLead: activeMoods.has("instrumental"),
      timeSignature,
    },
  });
  await applyLoadedSong(song, { historyLabel: `Compose ${song.meta.genreName}` });
}

async function reloadWithOverrides(patch, historyLabel = "Arrange Edit") {
  if (!currentSong) return;
  const m = currentSong.meta;
  const nextKeyRoot = "keyRoot" in patch ? patch.keyRoot : m.keyRoot;
  const nextBpm = "bpm" in patch ? patch.bpm : m.bpm;
  const song = compose2026Song({
    prompt: m.prompt,
    genreId: m.genreId,
    keyRoot: nextKeyRoot,
    bpm: nextBpm,
    seed: m.seed,
    overrides: {
      keysProg: m.keysProg,
      guitarProg: m.guitarProg,
      stringsProg: m.stringsProg,
      moods: m.moods,
      noLead: m.noLead,
      noArp: m.noArp,
      timeSignature: m.timeSignature,
      dropSilence: m.dropSilence,
      keyModulation: m.keyModulation,
      tempoRamp: m.tempoRamp,
      grooveFeel: m.grooveFeel,
      humanizeMs: m.humanizeMs,
      humanizeVel: m.humanizeVel,
      sections: m.sectionTemplates,
      customChords: m.customChords,
      automation: currentSong.automation,
      drumSeed: m.drumSeed,
      leadSeed: m.leadSeed,
      chordSeed: m.chordSeed,
      ...patch,
    },
  });
  await applyLoadedSong(song, { preserveOverrides: true, historyLabel });
}

async function handleRemixStem(kind) {
  if (!currentSong) return;
  const next = regenerateStem(currentSong, kind);
  els.stemStatus.textContent = `กำลังรีมิกซ์เฉพาะ ${kind}...`;
  await applyLoadedSong(next, { preserveOverrides: true, historyLabel: `Remix ${kind}` });
}

function handleSelectStem(stemId) {
  selectedStemId = stemId;
  timelineView?.syncSelected();
  timelineView?.redraw();
  dockViews?.syncMixerControls();
  fxEqView?.render();
  renderInspector();
}

/* ================= LIVE MIDI / PADS QUANTIZED RECORDING ================= */
function recordLiveDrumEvent(type, vel = 0.88) {
  if (!liveRecArmed || !currentSong) return;
  const tRaw = studio.getCurrentTime();
  const spBeat = 60 / (currentSong.meta.bpm || 120);
  const qTime = quantizeTime(tRaw, spBeat, liveRecConfig.gridDiv, liveRecConfig.quantize);
  currentSong.drums.push({ type, time: qTime, vel, pan: 0 });
  currentSong.drums.sort((a, b) => a.time - b.time);
  if (type === "kick") {
    currentSong.kickTimes.push(qTime);
    currentSong.kickTimes.sort((a, b) => a - b);
  }
  timelineView?.redraw();
  dockViews?.refreshEditor();
}

function recordLiveNoteEvent(midi, vel = 0.78) {
  if (!liveRecArmed || !currentSong) return;
  const tRaw = studio.getCurrentTime();
  const spBeat = 60 / (currentSong.meta.bpm || 120);
  const qTime = quantizeTime(tRaw, spBeat, liveRecConfig.gridDiv, liveRecConfig.quantize);
  const targetArr = selectedStemId === "bass" ? currentSong.bass : currentSong.lead;
  targetArr.push({
    time: qTime,
    dur: +(spBeat * 0.48).toFixed(3),
    midi,
    vel,
    vowel: "a",
    slideFrom: null,
  });
  targetArr.sort((a, b) => a.time - b.time);
  timelineView?.redraw();
  dockViews?.refreshEditor();
}

async function toggleLiveRec() {
  if (!currentSong || !studio.workerReady) return;
  if (liveRecArmed) {
    liveRecArmed = false;
    els.recBtn.classList.remove("recording");
    dockViews?.syncLiveRecState(false);
    pushHistory("Live MIDI/Pad Recording");
    await studio.hotReloadEvents();
    return;
  }
  liveRecArmed = true;
  els.recBtn.classList.add("recording");
  dockViews?.syncLiveRecState(true);
  if (!studio.playing) {
    if (studio.settings.countInBars > 0) {
      els.stemStatus.textContent = "Count-in กำลังเริ่ม...";
      await studio.runCountIn(studio.settings.countInBars, (rem) => {
        els.stemStatus.textContent = `Count-In: ${rem}...`;
      });
    }
    els.stemStatus.textContent = "🔴 กำลังบันทึก Live MIDI / Pads (Quantize ON)";
    await studio.play();
  }
}

function syncRefTopButton() {
  if (!studio.refTrack) {
    els.refAbTopBtn.classList.add("hidden");
    return;
  }
  els.refAbTopBtn.classList.remove("hidden");
  const isRef = Boolean(studio.settings.referenceABActive);
  els.refAbTopBtn.textContent = isRef ? "Ref: B (REF)" : "Ref: A (MIX)";
  els.refAbTopBtn.classList.toggle("active-warn", isRef);
}

function loopUi() {
  if (currentSong) {
    const t = studio.getCurrentTime();
    const dur = currentSong.meta.durationSec;
    const secPerBar = currentSong.meta.secPerBar || 2.4;
    const bpb = currentSong.meta.beatsPerBar || 4;
    const barIdx = Math.min(currentSong.meta.totalBars, Math.floor(t / secPerBar) + 1);
    const beatIdx = Math.min(bpb, Math.floor(((t % secPerBar) / secPerBar) * bpb) + 1);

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
    if (els.dockFxEq.classList.contains("active")) fxEqView?.updateMeters();
  }
  requestAnimationFrame(loopUi);
}

async function boot() {
  loadSavedLibrary();
  renderKeyOptions();
  renderPromptChips();
  renderGenreCards();
  renderMoodChips();

  // Populate Export Solo Stem Dropdown (all 10 stems!)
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
    onSeek: (sec, opts) => {
      studio.seek(sec);
      if (opts?.play && !studio.playing) studio.play(sec);
    },
    onSectionLoop: (sec) => {
      if (studio.loopRegion && studio.loopRegion.sectionId === sec.id) {
        studio.setLoopRegion(null);
        els.dockLoopPill.classList.add("hidden");
      } else {
        studio.setLoopRegion({ sectionId: sec.id, startSec: sec.startSec, endSec: sec.endSec });
        els.dockLoopPill.textContent = `Loop: ${sec.shortLabel}`;
        els.dockLoopPill.classList.remove("hidden");
        studio.seek(sec.startSec);
        if (!studio.playing) studio.play(sec.startSec);
      }
    },
    onArrangeChange: (patch, label) => reloadWithOverrides(patch, label),
    onAutomationChange: (label) => pushHistory(label),
    onDropAudioFile: async (file) => {
      try {
        await studio.importUserSample(file);
        timelineView?.redraw();
        vocalSampleView?.render();
        switchDockTab("vocal");
      } catch (err) {
        els.stemStatus.textContent = `นำเข้าไฟล์เสียงไม่สำเร็จ: ${err.message}`;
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
    onSongDataMutated: () => {
      timelineView?.redraw();
      pushHistory("Piano Roll / Pattern Edit");
    },
    onLiveDrumHit: (type, vel) => recordLiveDrumEvent(type, vel),
    onLiveNoteHit: (midi, vel) => recordLiveNoteEvent(midi, vel),
    onMasterPresetChange: () => updateBitrateUI(),
    onReferenceStateChange: () => syncRefTopButton(),
    onMidiSelect: (id) => midiController?.selectInput(id),
    onRecToggle: () => toggleLiveRec(),
    getLiveRecConfig: () => liveRecConfig,
  });

  fxEqView = createFxEqView({
    rootEl: els.dockFxEq,
    studio,
    getSelectedStem: () => selectedStemId,
    onStemMutated: (label) => {
      renderInspector();
      pushHistory(label || "EQ/FX Edit");
    },
  });

  vocalSampleView = createVocalSampleView({
    rootEl: els.dockVocal,
    studio,
    getSong: () => currentSong,
    onSongMutated: (label) => {
      timelineView?.redraw();
      dockViews?.refreshEditor();
      pushHistory(label || "Vocal/Sample Edit");
    },
    onApplyChords: (chordSpecs) => {
      reloadWithOverrides({ customChords: chordSpecs }, "Apply Hum-to-Melody Chords");
    },
  });

  // Web MIDI API Hardware Controller
  midiController = new MidiInputController({
    onNoteOn: ({ midi, vel }) => {
      studio.triggerLiveNote(midi, 0.55, vel);
      recordLiveNoteEvent(midi, vel);
    },
    onDrumHit: ({ type, vel }) => {
      studio.triggerLiveDrum(type, vel);
      recordLiveDrumEvent(type, vel);
    },
    onStateChange: (info) => dockViews?.syncMidiState(info),
  });
  midiController.init();

  updateBitrateUI();

  // Sidebar & Dock Tabs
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

let restorePromise = Promise.resolve();
async function runUndo() {
  const prev = history.undo();
  syncUndoRedoButtons();
  if (!prev) return false;
  restorePromise = restorePromise.then(() => restoreSnapshot(prev.state));
  await restorePromise;
  return true;
}

async function runRedo() {
  const next = history.redo();
  syncUndoRedoButtons();
  if (!next) return false;
  restorePromise = restorePromise.then(() => restoreSnapshot(next.state));
  await restorePromise;
  return true;
}

  // Transport, Undo/Redo, Record, Metronome, Time Sig, Ref A/B
  window.addEventListener("pointerdown", () => { studio.unlockAudio(); }, { passive: true });
  els.undoBtn.addEventListener("click", () => { runUndo(); });
  els.redoBtn.addEventListener("click", () => { runRedo(); });
  els.rwBtn.addEventListener("click", () => studio.seek(studio.loopRegion ? studio.loopRegion.startSec : 0));
  els.playBtn.addEventListener("click", async () => {
    if (studio.playing) {
      studio.pause();
    } else {
      const ok = await studio.play();
      if (!ok || studio.ctx?.state !== "running") {
        els.statusPill.className = "pill err";
        els.statusPill.textContent = "เสียงถูกบล็อก — กด 🔊 เทสเสียง หรือเช็ก Brave Shields";
      } else {
        els.statusPill.className = studio.workerReady ? "pill ok" : "pill loading";
        els.statusPill.textContent = studio.workerReady
          ? "พร้อมใช้งาน 48 kHz · 4 SF3 Stems · Pro DAW"
          : "กำลังเล่นเสียง DSP สด · โหลด SF3 อยู่เบื้องหลัง...";
        // Verify WebAudio clock actually advances; auto-fallback to HTML5 <audio> WAV if stalled!
        const t0 = studio.ctx.currentTime;
        setTimeout(async () => {
          if (!studio.playing || !studio.ctx) return;
          if (studio.ctx.currentTime <= t0 + 0.005) {
            els.statusPill.className = "pill err";
            els.statusPill.textContent = "⚠️ WebAudio ค้าง — ลองปิด Brave Shields หรือสลับลำโพง FxSound";
            if (studio.workerReady) {
              try {
                await studio.renderAndPlayHtmlAudio(30);
                els.stemStatus.textContent = "🔁 สลับเล่นผ่าน HTML5 <audio> WAV ชั่วคราว (30 วินาทีแรก)";
              } catch {}
            }
          }
        }, 700);
      }
    }
  });
  els.testSoundBtn?.addEventListener("click", async () => {
    const orig = els.testSoundBtn.textContent;
    const res = await studio.playTestTone();
    if (res.ok && res.webAudioAdvancing) {
      els.stemStatus.textContent = `🔊 เสียงปกติ (WebAudio ${res.sampleRate}Hz · Δt=${res.delta}s)`;
      els.testSoundBtn.textContent = "✓ มีเสียง";
      if (studio.workerReady) {
        els.statusPill.className = "pill ok";
        els.statusPill.textContent = "พร้อมใช้งาน 48 kHz · 4 SF3 Stems · Pro DAW";
      }
    } else if (!res.webAudioAdvancing && res.htmlAudioOk) {
      els.stemStatus.textContent = "⚠️ WebAudio ค้างในเบราว์เซอร์นี้ (แต่ <audio> ดัง) — กำลังรีเซ็ต AudioContext...";
      els.testSoundBtn.textContent = "⚠️ รีเซ็ตเสียง";
      await studio.resetAudioContext();
    } else {
      els.stemStatus.textContent = `⚠️ เบราว์เซอร์/ระบบบล็อกเสียง (${res.state}) — เช็ก Brave Shields / ลำโพง FxSound`;
      els.testSoundBtn.textContent = "⚠️ ถูกบล็อก";
    }
    setTimeout(() => { els.testSoundBtn.textContent = orig; }, 2400);
  });
  els.recBtn.addEventListener("click", () => toggleLiveRec());
  els.stopBtn.addEventListener("click", () => {
    if (liveRecArmed) toggleLiveRec();
    studio.stop();
  });
  els.loopBtn.addEventListener("click", () => {
    studio.loop = !studio.loop;
    els.loopBtn.classList.toggle("on", studio.loop);
  });
  els.metroBtn.addEventListener("click", () => {
    const on = !studio.settings.metronomeEnabled;
    studio.updateSetting("metronomeEnabled", on);
    els.metroBtn.classList.toggle("on", on);
  });
  els.refAbTopBtn.addEventListener("click", () => {
    studio.toggleReferenceAB();
    syncRefTopButton();
    dockViews?.syncRefAbState();
  });
  els.layoutQuickBtn.addEventListener("click", () => {
    const idx = LAYOUT_ORDER.indexOf(studio.settings.layout);
    const next = LAYOUT_ORDER[(idx + 1) % LAYOUT_ORDER.length];
    studio.updateSetting("layout", next);
    dockViews?.syncSpatialControls();
    updateBitrateUI();
  });

  // Song Generation & Global Tempo/Key/TimeSig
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
  els.bpmInput.addEventListener("change", () => {
    const nextBpm = Math.max(60, Math.min(180, Number(els.bpmInput.value) || currentSong?.meta.bpm || 112));
    if (currentSong) reloadWithOverrides({ bpm: nextBpm }, `BPM ${nextBpm}`);
    else generateAndLoad();
  });
  els.keySelect.addEventListener("change", () => {
    const raw = els.keySelect.value;
    const nextKey = raw === "" ? null : Number(raw);
    if (currentSong) reloadWithOverrides({ keyRoot: nextKey }, `Key ${raw === "" ? "AUTO" : NOTE_NAMES[nextKey]}`);
    else generateAndLoad();
  });
  els.timeSigSelect.addEventListener("change", () => reloadWithOverrides({ timeSignature: els.timeSigSelect.value }, `Time Sig ${els.timeSigSelect.value}`));
  els.songTitleInput.addEventListener("change", () => {
    if (currentSong) {
      currentSong.meta.title = els.songTitleInput.value.trim() || currentSong.meta.title;
      els.expMetaTitle.value = currentSong.meta.title;
      refreshCoverPreview();
    }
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

  // Export & Release Studio Modal
  els.exportOpenBtn.addEventListener("click", () => {
    updateBitrateUI();
    refreshCoverPreview();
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
  els.expMasterPreset.addEventListener("change", () => {
    studio.updateSetting("masterPreset", els.expMasterPreset.value);
    dockViews?.syncMasterPreset(els.expMasterPreset.value);
    updateBitrateUI();
  });
  els.expBitdepth.addEventListener("change", () => {
    studio.settings.bitDepth = Number(els.expBitdepth.value) || 24;
    updateBitrateUI();
  });

  // Cover Art Upload & Auto-Gen
  els.expCoverUploadBtn.addEventListener("click", () => els.expCoverFile.click());
  els.expCoverFile.addEventListener("change", () => {
    const f = els.expCoverFile.files?.[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => { customCoverImg = img; refreshCoverPreview(); };
    img.src = URL.createObjectURL(f);
  });
  els.expCoverGenBtn.addEventListener("click", () => {
    customCoverImg = null;
    coverVariantSeed++;
    refreshCoverPreview();
  });
  for (const inp of [els.expMetaTitle, els.expMetaArtist, els.expMetaAlbum, els.expMetaYear]) {
    inp.addEventListener("input", refreshCoverPreview);
  }

  const showStats = (prefix, r, extra = "") => {
    els.expStatsBox.classList.remove("hidden");
    els.expStatsBox.textContent = `${prefix}${r.spec.channels}ch · 48kHz · ${r.stats.lufs} LUFS (${r.preset?.short || ""}) · TP ${r.stats.truePeakDb} dBTP · Corr ${r.stats.stereoCorr} · LowMono ${r.stats.lowEndCorr}${extra}`;
  };

  const runWavExport = async (soloStemId = null) => {
    if (!currentSong || !studio.workerReady) return;
    const btn = soloStemId ? els.expStemBtn : els.expMasterBtn;
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "กำลังเรนเดอร์ 48 kHz...";
    try {
      const bitDepth = Number(els.expBitdepth.value) || 24;
      const layout = els.expLayout.value;
      const r = await studio.renderExportWav({ layout, bitDepth, soloStemId, masterPreset: els.expMasterPreset.value });
      showStats(soloStemId ? `[STEM: ${soloStemId.toUpperCase()}] ` : "[WAV] ", r, ` · ${bitDepth}-bit`);
      const suffix = soloStemId ? `-stem-${soloStemId}` : "";
      downloadBlob(r.blob, `${currentSong.meta.genreId}${suffix}-${layout}-${bitDepth}bit-48k.wav`);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  };

  els.expMasterBtn.addEventListener("click", () => runWavExport(null));
  els.expStemBtn.addEventListener("click", () => runWavExport(els.expStemSel.value));

  // MP3 320 kbps + ID3v2.3 + Embedded Cover Art
  els.expMp3Btn.addEventListener("click", async () => {
    if (!currentSong || !studio.workerReady) return;
    const orig = els.expMp3Btn.textContent;
    els.expMp3Btn.disabled = true;
    els.expMp3Btn.textContent = "กำลังเข้ารหัส .MP3...";
    try {
      const r = await studio.renderExportAudio({ layout: els.expLayout.value, masterPreset: els.expMasterPreset.value });
      const meta = getReleaseMetadata();
      const coverBytes = await canvasToJpegBytes(els.expCoverCanvas, 0.86);
      const mp3Bytes = encodeMp3WithId3(r.channels, r.sampleRate, { kbps: 320, metadata: meta, coverBytes, coverMime: "image/jpeg" });
      showStats("[MP3 320k + ID3v2] ", r, ` · ${(mp3Bytes.length / 1048576).toFixed(2)} MB`);
      downloadBlob(new Blob([mp3Bytes], { type: "audio/mpeg" }), `${currentSong.meta.genreId}-320k.mp3`);
    } finally {
      els.expMp3Btn.disabled = false;
      els.expMp3Btn.textContent = orig;
    }
  });

  // FLAC Lossless + VORBIS_COMMENT + PICTURE Cover Art
  els.expFlacBtn.addEventListener("click", async () => {
    if (!currentSong || !studio.workerReady) return;
    const orig = els.expFlacBtn.textContent;
    els.expFlacBtn.disabled = true;
    els.expFlacBtn.textContent = "กำลังเข้ารหัส .FLAC...";
    try {
      const bitDepth = Number(els.expBitdepth.value) === 24 ? 24 : 16;
      const r = await studio.renderExportAudio({ layout: els.expLayout.value, masterPreset: els.expMasterPreset.value });
      const meta = getReleaseMetadata();
      const coverBytes = await canvasToJpegBytes(els.expCoverCanvas, 0.86);
      const flacBytes = encodeFlacLossless(r.channels, r.sampleRate, { bitDepth, metadata: meta, coverBytes, coverMime: "image/jpeg" });
      showStats(`[FLAC ${bitDepth}-bit Lossless] `, r, ` · ${(flacBytes.length / 1048576).toFixed(2)} MB`);
      downloadBlob(new Blob([flacBytes], { type: "audio/flac" }), `${currentSong.meta.genreId}-${bitDepth}bit-48k.flac`);
    } finally {
      els.expFlacBtn.disabled = false;
      els.expFlacBtn.textContent = orig;
    }
  });

  // 1-Click ZIP All Stems (Master + Active Stems WAV + MIDI + JSON + Cover)
  els.expZipBtn.addEventListener("click", async () => {
    if (!currentSong || !studio.workerReady) return;
    const orig = els.expZipBtn.textContent;
    els.expZipBtn.disabled = true;
    try {
      const files = {};
      const layout = els.expLayout.value;
      const bitDepth = Number(els.expBitdepth.value) === 16 ? 16 : 24;
      const base = currentSong.meta.genreId;

      els.expZipBtn.textContent = "ZIP: Master...";
      const masterRes = await studio.renderExportAudio({ layout, masterPreset: els.expMasterPreset.value });
      files[`${base}-MASTER-${layout}-${bitDepth}bit.wav`] = encodeWaveExtensible(masterRes.channels, masterRes.sampleRate, { bitDepth, layout });

      const activeStems = STEMS_META.filter((s) => {
        if (s.id === "vocal") return studio.vocalTakes.some((t) => t.active);
        if (s.id === "sample") return Boolean(studio.userSample);
        return true;
      });
      for (let i = 0; i < activeStems.length; i++) {
        const sm = activeStems[i];
        els.expZipBtn.textContent = `ZIP: ${sm.short} (${i + 1}/${activeStems.length})...`;
        const sr = await studio.renderExportAudio({ layout: "2.0", soloStemId: sm.id });
        files[`stems/${String(i + 1).padStart(2, "0")}-${sm.id}-48k-${bitDepth}bit.wav`] = encodeWaveExtensible(sr.channels, sr.sampleRate, { bitDepth, layout: "2.0" });
      }
      files[`${base}.mid`] = currentSong.midiBytes;
      files[`${base}-project.json`] = new TextEncoder().encode(exportSongJson(currentSong));
      const coverBytes = await canvasToJpegBytes(els.expCoverCanvas, 0.88);
      if (coverBytes) files["cover-art.jpg"] = coverBytes;

      els.expZipBtn.textContent = "กำลังแพ็ค .ZIP...";
      const zipBytes = createStemsZip(files);
      showStats(`[ZIP ALL STEMS: ${Object.keys(files).length} ไฟล์] `, masterRes, ` · ${(zipBytes.length / 1048576).toFixed(1)} MB`);
      downloadBlob(new Blob([zipBytes], { type: "application/zip" }), `${base}-all-stems-pack.zip`);
    } finally {
      els.expZipBtn.disabled = false;
      els.expZipBtn.textContent = orig;
    }
  });

  // Audio-Reactive Visualizer Video Export (.WebM)
  els.expVidBtn.addEventListener("click", async () => {
    if (!currentSong || !studio.workerReady) return;
    const orig = els.expVidBtn.textContent;
    els.expVidBtn.disabled = true;
    try {
      const aspect = els.expVidAspect.value;
      const durVal = els.expVidDur.value;
      const chSec = currentSong.meta.sections.find((s) => (s.id || "").includes("chorus")) || currentSong.meta.sections[0];
      const startSec = durVal === "full" ? 0 : (chSec?.startSec || 0);
      const durationSec = durVal === "full" ? currentSong.meta.durationSec : Number(durVal) || 15;
      const res = await exportVisualizerVideo({
        studio,
        song: currentSong,
        coverCanvas: els.expCoverCanvas,
        metadata: getReleaseMetadata(),
        aspect,
        startSec,
        durationSec,
        onProgress: ({ pct }) => { els.expVidBtn.textContent = `🎬 กำลังอัดวิดีโอ ${pct}%...`; },
      });
      els.expStatsBox.classList.remove("hidden");
      els.expStatsBox.textContent = `[VIDEO ${aspect} .WebM] ${res.durationSec.toFixed(1)}s · ${(res.blob.size / 1048576).toFixed(2)} MB · ${res.mimeType}`;
      downloadBlob(res.blob, `${currentSong.meta.genreId}-visualizer-${aspect.replace(":", "x")}.webm`);
    } catch (err) {
      els.expStatsBox.classList.remove("hidden");
      els.expStatsBox.textContent = `Video export error: ${err.message}`;
    } finally {
      els.expVidBtn.disabled = false;
      els.expVidBtn.textContent = orig;
    }
  });

  els.expMidBtn.addEventListener("click", () => {
    if (!currentSong) return;
    downloadBlob(new Blob([currentSong.midiBytes], { type: "audio/midi" }), `${currentSong.meta.genreId}.mid`);
  });
  els.expJsonBtn.addEventListener("click", () => {
    if (!currentSong) return;
    downloadBlob(new Blob([exportSongJson(currentSong)], { type: "application/json" }), `${currentSong.meta.genreId}-project.json`);
  });

  // Global Keyboard Shortcuts (Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y, Space, Escape, Live Pads)
  window.addEventListener("keydown", async (e) => {
    const inInput = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if ((e.ctrlKey || e.metaKey) && !inInput) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        await runUndo();
        return;
      }
      if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        await runRedo();
        return;
      }
    }
    if (inInput) return;
    if (e.code === "Space" && currentSong) {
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
    history,
    undo: runUndo,
    redo: runRedo,
    getSong: () => currentSong,
    generateAndLoad,
    reloadWithOverrides,
    setDockTab: switchDockTab,
    setSideTab: switchSideTab,
    selectStem: handleSelectStem,
    toggleArranger: (v) => timelineView?.toggleArranger(v),
    toggleAutomation: (v) => timelineView?.toggleAutomation(v),
    openExport: () => { refreshCoverPreview(); els.exportModal.classList.remove("hidden"); },
    closeExport: () => els.exportModal.classList.add("hidden"),
    playTestTone: () => studio.playTestTone(),
    encodeMp3WithId3,
    encodeFlacLossless,
    createStemsZip,
    canvasToJpegBytes,
    exportVisualizerVideo,
  };

  await generateAndLoad();
  studio.currentSong = currentSong;
  setTransportEnabled(true, { allowExport: false });
  els.statusPill.className = "pill loading";
  els.statusPill.textContent = "กด ▶ เล่นได้เลย · กำลังโหลดเสียงจริง SF3...";
  loopUi();

  try {
    await studio.init(({ pct, text }) => {
      els.loadText.textContent = text;
      els.loadPct.textContent = `${pct}%`;
      els.loadBar.style.width = `${pct}%`;
    });
    await studio.loadSong(currentSong, (txt) => { els.stemStatus.textContent = txt; });
    timelineView?.redraw();
    renderInspector();
    setTransportEnabled(true, { allowExport: true });
    els.statusPill.className = "pill ok";
    els.statusPill.textContent = "พร้อมใช้งาน 48 kHz · 4 SF3 Stems · Pro DAW";
    setTimeout(() => els.loadBanner.classList.add("hidden"), 500);
  } catch (err) {
    console.error(err);
    els.statusPill.className = "pill err";
    els.statusPill.textContent = `ผิดพลาด: ${err.message}`;
  }
}

boot();
