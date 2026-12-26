// Bottom Studio Dock Views (4 แท็บมืออาชีพ):
// 1. Mixer Console (8 vertical channel strips + Master strip + live spectrum)
// 2. 3D Atmos Spatial Stage (Interactive Drag-and-Drop 3D Radar + Layout Pills + Sidechain/Width/Reverb + Phase Corr)
// 3. Pattern & Piano Roll Editor (16-step Drum Sequencer + Lead/Bass Piano Roll + Remix Stem)
// 4. Live Pads & Smart Chords (Q-F Drum Pads + 1-8 Diatonic Smart Chords + Z-M Live Keys)

import { MASTERING_PRESET_LIST } from "../audio/fx-rack.js";
import { STEMS_META } from "../audio/spatial-studio.js";
import { NOTE_NAMES, SCALES } from "../composer/theory.js";

const DRUM_ROWS = [
  { id: "kick", label: "Kick" },
  { id: "snare", label: "Snare" },
  { id: "clap", label: "Clap" },
  { id: "chat", label: "Hi-Hat" },
  { id: "ohat", label: "Open Hat" },
  { id: "shaker", label: "Shaker" },
];

const DRUM_PADS = [
  { type: "kick", label: "KICK", key: "Q", color: "#38bdf8" },
  { type: "snare", label: "SNARE", key: "W", color: "#f97316" },
  { type: "clap", label: "CLAP", key: "E", color: "#f43f5e" },
  { type: "rim", label: "RIM", key: "R", color: "#eab308" },
  { type: "chat", label: "HI-HAT", key: "A", color: "#22d3ee" },
  { type: "ohat", label: "OPEN HAT", key: "S", color: "#10b981" },
  { type: "shaker", label: "SHAKER", key: "D", color: "#a855f7" },
  { type: "crash", label: "CRASH", key: "F", color: "#fb923c" },
];

const LIVE_KEYS = [
  { off: 0, label: "C", key: "Z" },
  { off: 2, label: "D", key: "X" },
  { off: 4, label: "E", key: "C" },
  { off: 5, label: "F", key: "V" },
  { off: 7, label: "G", key: "B" },
  { off: 9, label: "A", key: "N" },
  { off: 11, label: "B", key: "M" },
  { off: 12, label: "C+", key: "," },
];

function gainToDb(g) {
  if (g <= 0.001) return "-∞";
  const db = 20 * Math.log10(g);
  return `${db > 0 ? "+" : ""}${db.toFixed(1)}`;
}

export function createDockViews({
  mixerEl,
  spatialEl,
  editorEl,
  padsEl,
  studio,
  getSong,
  getSelectedStem,
  onSelectStem,
  onLayoutChange,
  onMixerSync,
  onRemixStem,
  onSongDataMutated,
  onLiveDrumHit,
  onLiveNoteHit,
  onMasterPresetChange,
  onReferenceStateChange,
  onMidiSelect,
  onRecToggle,
  getLiveRecConfig,
}) {
  const freqData = new Uint8Array(128);
  let stripRefs = new Map();
  let spectrumCanvas = null;
  let masterMeterL = null;
  let masterMeterR = null;
  let masterFader = null;

  let radarCanvas = null;
  let draggingStemId = null;
  let corrFillEl = null;
  let corrValEl = null;
  let layoutBtns = [];
  let spatialValEls = {};

  let activeEditSectionId = "chorus1";
  let activeEditTrack = "lead"; // "lead" | "bass"
  let drumGridEl = null;
  let pianoCanvas = null;
  let editSecSel = null;
  let editTrackBtns = [];

  let smartChordsEl = null;
  let refAbBtn = null;
  let refInfoEl = null;
  let masterPresetSel = null;
  let midiDevSel = null;
  let midiBadgeEl = null;
  let padRecBtn = null;

  /* ================= 1. MIXER CONSOLE ================= */
  function buildMixer() {
    mixerEl.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "mx-layout";

    const stripsRow = document.createElement("div");
    stripsRow.className = "mx-strips";
    stripRefs = new Map();

    for (const sm of STEMS_META) {
      const ch = document.createElement("div");
      ch.className = "mx-strip";
      ch.dataset.stemId = sm.id;
      ch.style.setProperty("--stem-color", sm.color);

      const hdr = document.createElement("button");
      hdr.type = "button";
      hdr.className = "mx-ch-hdr";
      hdr.textContent = `${sm.icon} ${sm.short}`;
      hdr.title = `${sm.label} — ${sm.desc}`;
      hdr.addEventListener("click", () => {
        onSelectStem(sm.id);
        syncMixerControls();
      });

      const panRow = document.createElement("div");
      panRow.className = "mx-pan-wrap";
      const panLbl = document.createElement("span");
      panLbl.textContent = "PAN";
      const panInp = document.createElement("input");
      panInp.type = "range";
      panInp.min = "-25";
      panInp.max = "25";
      panInp.value = "0";
      panInp.addEventListener("input", () => {
        studio.updateStemOverride(sm.id, { x: Number(panInp.value) / 10 });
      });
      panRow.append(panLbl, panInp);

      const faderZone = document.createElement("div");
      faderZone.className = "mx-fader-zone";
      const fader = document.createElement("input");
      fader.type = "range";
      fader.className = "mx-v-fader";
      fader.min = "0";
      fader.max = "150";
      fader.value = "100";
      const meter = document.createElement("div");
      meter.className = "mx-meter";
      const meterFill = document.createElement("div");
      meterFill.className = "mx-meter-fill";
      meter.appendChild(meterFill);
      faderZone.append(fader, meter);

      const dbTxt = document.createElement("div");
      dbTxt.className = "mx-db";
      dbTxt.textContent = "0.0 dB";
      fader.addEventListener("input", () => {
        const val = Number(fader.value) / 100;
        dbTxt.textContent = `${gainToDb(val)} dB`;
        studio.updateStemOverride(sm.id, { gain: val });
        onMixerSync();
      });

      const ms = document.createElement("div");
      ms.className = "mx-ms";
      const mBtn = document.createElement("button");
      mBtn.type = "button";
      mBtn.className = "led-btn mute";
      mBtn.textContent = "M";
      mBtn.addEventListener("click", () => {
        const ov = studio.settings.stemOverrides[sm.id] || {};
        studio.updateStemOverride(sm.id, { muted: !ov.muted });
        syncMixerControls();
        onMixerSync();
      });
      const sBtn = document.createElement("button");
      sBtn.type = "button";
      sBtn.className = "led-btn solo";
      sBtn.textContent = "S";
      sBtn.addEventListener("click", () => {
        const ov = studio.settings.stemOverrides[sm.id] || {};
        studio.updateStemOverride(sm.id, { solo: !ov.solo });
        syncMixerControls();
        onMixerSync();
      });
      ms.append(mBtn, sBtn);

      ch.append(hdr, panRow, faderZone, dbTxt, ms);
      stripsRow.appendChild(ch);
      stripRefs.set(sm.id, { ch, fader, panInp, dbTxt, meterFill, mBtn, sBtn });
    }

    // Master Strip
    const mst = document.createElement("div");
    mst.className = "mx-strip master";
    const mHdr = document.createElement("div");
    mHdr.className = "mx-ch-hdr";
    mHdr.textContent = "MASTER";

    const mZone = document.createElement("div");
    mZone.className = "mx-fader-zone";
    masterFader = document.createElement("input");
    masterFader.type = "range";
    masterFader.className = "mx-v-fader";
    masterFader.min = "0";
    masterFader.max = "150";
    masterFader.value = String(Math.round(studio.settings.masterGainVal * 100));
    const mDb = document.createElement("div");
    mDb.className = "mx-db";
    mDb.textContent = `${gainToDb(studio.settings.masterGainVal)} dB`;
    masterFader.addEventListener("input", () => {
      const val = Number(masterFader.value) / 100;
      mDb.textContent = `${gainToDb(val)} dB`;
      studio.updateSetting("masterGainVal", val);
    });

    const dualMeter = document.createElement("div");
    dualMeter.className = "mx-dual-meter";
    const mLTrack = document.createElement("div");
    mLTrack.className = "mx-meter";
    masterMeterL = document.createElement("div");
    masterMeterL.className = "mx-meter-fill";
    mLTrack.appendChild(masterMeterL);
    const mRTrack = document.createElement("div");
    mRTrack.className = "mx-meter";
    masterMeterR = document.createElement("div");
    masterMeterR.className = "mx-meter-fill";
    mRTrack.appendChild(masterMeterR);
    dualMeter.append(mLTrack, mRTrack);
    mZone.append(masterFader, dualMeter);

    const mFoot = document.createElement("div");
    mFoot.className = "mx-db";
    mFoot.textContent = "48kHz";
    mst.append(mHdr, mZone, mDb, mFoot);
    stripsRow.appendChild(mst);

    // Spectrum + Group Buses + Mastering Preset + Reference Track A/B Panel
    const specBox = document.createElement("div");
    specBox.className = "mx-spec-box";

    const busRow = document.createElement("div");
    busRow.className = "mx-bus-row";
    const mkBusSl = (lbl, key, min, max, def, fmt) => {
      const w = document.createElement("label");
      w.className = "mx-bus-sl";
      w.innerHTML = `<span>${lbl} <em>${fmt(def)}</em></span>`;
      const inp = document.createElement("input");
      inp.type = "range"; inp.min = String(min); inp.max = String(max); inp.step = "0.02"; inp.value = String(def);
      inp.addEventListener("input", () => {
        const v = Number(inp.value);
        w.querySelector("em").textContent = fmt(v);
        studio.updateBus(key, v);
      });
      w.appendChild(inp);
      return w;
    };
    busRow.append(
      mkBusSl("Drum Bus", "drums", 0, 1.5, studio.settings.buses.drums, (v) => `${Math.round(v * 100)}%`),
      mkBusSl("Parallel NY Comp", "parallelDrumComp", 0, 1, studio.settings.buses.parallelDrumComp, (v) => `${Math.round(v * 100)}%`),
      mkBusSl("Music Bus", "music", 0, 1.5, studio.settings.buses.music, (v) => `${Math.round(v * 100)}%`),
      mkBusSl("Vocal Bus", "vocal", 0, 1.5, studio.settings.buses.vocal, (v) => `${Math.round(v * 100)}%`),
    );

    const masterRow = document.createElement("div");
    masterRow.className = "mx-master-row";
    masterPresetSel = document.createElement("select");
    masterPresetSel.className = "ed-select tiny";
    masterPresetSel.title = "Mastering Loudness Target Preset";
    for (const mp of MASTERING_PRESET_LIST) {
      const o = document.createElement("option");
      o.value = mp.id;
      o.textContent = `Target: ${mp.label}`;
      if (studio.settings.masterPreset === mp.id) o.selected = true;
      masterPresetSel.appendChild(o);
    }
    masterPresetSel.addEventListener("change", () => {
      studio.updateSetting("masterPreset", masterPresetSel.value);
      onMasterPresetChange?.(masterPresetSel.value);
    });

    const refFileInp = document.createElement("input");
    refFileInp.type = "file";
    refFileInp.accept = "audio/*,.wav,.mp3,.ogg,.flac";
    refFileInp.className = "hidden";
    refFileInp.addEventListener("change", async () => {
      const f = refFileInp.files?.[0];
      if (!f) return;
      const r = await studio.loadReferenceTrack(f);
      if (refInfoEl) refInfoEl.textContent = `Ref: ${r.name.slice(0, 16)} (${r.lufs} LUFS · ${r.gainMatchDb >= 0 ? "+" : ""}${r.gainMatchDb}dB)`;
      if (refAbBtn) refAbBtn.disabled = false;
      onReferenceStateChange?.();
    });

    const refLoadBtn = document.createElement("button");
    refLoadBtn.type = "button"; refLoadBtn.className = "btn ghost tiny"; refLoadBtn.textContent = "⬆ Reference Track";
    refLoadBtn.addEventListener("click", () => refFileInp.click());

    refAbBtn = document.createElement("button");
    refAbBtn.type = "button"; refAbBtn.className = "btn ghost tiny"; refAbBtn.textContent = "A/B: MIX"; refAbBtn.disabled = true;
    refAbBtn.addEventListener("click", () => {
      const on = studio.toggleReferenceAB();
      refAbBtn.textContent = on ? "A/B: REF (B)" : "A/B: MIX (A)";
      refAbBtn.classList.toggle("active-warn", on);
      onReferenceStateChange?.();
    });
    masterRow.append(masterPresetSel, refFileInp, refLoadBtn, refAbBtn);

    refInfoEl = document.createElement("div");
    refInfoEl.className = "dock-sub-lbl";
    refInfoEl.textContent = "Live Master Spectrum (20 Hz – 20 kHz)";
    spectrumCanvas = document.createElement("canvas");
    spectrumCanvas.width = 420;
    spectrumCanvas.height = 104;
    spectrumCanvas.className = "mx-spectrum";
    specBox.append(busRow, masterRow, refInfoEl, spectrumCanvas);

    wrap.append(stripsRow, specBox);
    mixerEl.appendChild(wrap);
  }

  function syncMixerControls() {
    const song = getSong();
    const sel = getSelectedStem();
    for (const sm of STEMS_META) {
      const ref = stripRefs.get(sm.id);
      if (!ref) continue;
      const ov = studio.settings.stemOverrides[sm.id] || {};
      const defSp = song?.meta.spatialMap[sm.id] || { x: 0 };
      const val = ov.gain ?? 1;
      ref.ch.classList.toggle("selected", sm.id === sel);
      ref.fader.value = String(Math.round(val * 100));
      ref.dbTxt.textContent = `${gainToDb(val)} dB`;
      ref.panInp.value = String(Math.round((ov.x ?? defSp.x) * 10));
      ref.mBtn.classList.toggle("on", Boolean(ov.muted));
      ref.sBtn.classList.toggle("on", Boolean(ov.solo));
    }
  }

  /* ================= 2. 3D ATMOS SPATIAL STAGE ================= */
  function buildSpatial() {
    spatialEl.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "sp-layout";

    const radarCol = document.createElement("div");
    radarCol.className = "sp-radar-col";
    const rTitle = document.createElement("div");
    rTitle.className = "dock-sub-lbl";
    rTitle.textContent = "ลากลูกบอลเสียงได้สดๆ (3D Drag-and-Drop HRTF Radar)";
    radarCanvas = document.createElement("canvas");
    radarCanvas.width = 240;
    radarCanvas.height = 240;
    radarCanvas.className = "sp-radar";
    radarCol.append(rTitle, radarCanvas);

    // Interactive Pointer Dragging on 3D Radar
    const getRadarCoords = (e) => {
      const rect = radarCanvas.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const maxR = cx - 22;
      const x = ((e.clientX - rect.left - cx) / maxR) * 3.0;
      const z = ((e.clientY - rect.top - cy) / maxR) * 3.0;
      return {
        x: Math.max(-2.8, Math.min(2.8, x)),
        z: Math.max(-2.8, Math.min(2.8, z)),
      };
    };

    radarCanvas.addEventListener("pointerdown", (e) => {
      const song = getSong();
      if (!song) return;
      const pt = getRadarCoords(e);
      let bestId = null;
      let bestDist = 0.65;
      for (const sm of STEMS_META) {
        const ov = studio.settings.stemOverrides[sm.id] || {};
        const def = song.meta.spatialMap[sm.id] || { x: 0, z: 0 };
        const dx = (ov.x ?? def.x) - pt.x;
        const dz = (ov.z ?? def.z) - pt.z;
        const d = Math.hypot(dx, dz);
        if (d < bestDist) {
          bestDist = d;
          bestId = sm.id;
        }
      }
      if (bestId) {
        draggingStemId = bestId;
        radarCanvas.setPointerCapture(e.pointerId);
        onSelectStem(bestId);
        syncMixerControls();
      }
    });

    radarCanvas.addEventListener("pointermove", (e) => {
      if (!draggingStemId) return;
      const pt = getRadarCoords(e);
      studio.updateStemOverride(draggingStemId, { x: +pt.x.toFixed(2), z: +pt.z.toFixed(2) });
      onMixerSync();
    });

    radarCanvas.addEventListener("pointerup", () => { draggingStemId = null; });
    radarCanvas.addEventListener("pointercancel", () => { draggingStemId = null; });

    // Right Controls Column
    const ctrlCol = document.createElement("div");
    ctrlCol.className = "sp-ctrl-col";

    const layLbl = document.createElement("div");
    layLbl.className = "dock-sub-lbl";
    layLbl.textContent = "โหมดส่งออก & จำลองมิติเสียง (Spatial Format)";

    const layGrid = document.createElement("div");
    layGrid.className = "sp-layouts";
    layoutBtns = [];
    for (const [id, title, sub] of [
      ["2.0", "2.0 Stereo", "Mid/Side · <130Hz Mono"],
      ["binaural", "3D Binaural (Atmos)", "HRTF รอบทิศทางหูฟัง"],
      ["5.1", "5.1 Surround", "6 Ch (FL/FR/FC/LFE/SL/SR)"],
      ["7.1", "7.1 Surround", "8 Ch Atmos Bed"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `sp-lay-btn${studio.settings.layout === id ? " active" : ""}`;
      b.dataset.layout = id;
      const s = document.createElement("strong");
      s.textContent = title;
      const d = document.createElement("span");
      d.textContent = sub;
      b.append(s, d);
      b.addEventListener("click", () => {
        onLayoutChange(id);
        syncSpatialControls();
      });
      layGrid.appendChild(b);
      layoutBtns.push(b);
    }

    const sliders = document.createElement("div");
    sliders.className = "sp-sliders";
    spatialValEls = {};
    for (const [key, label, min, max, isZeroGlitch] of [
      ["sidechainAmount", "Sidechain Pump (Bass/Pads)", 0, 100, false],
      ["stereoWidth", "Stereo / Spatial Width", 50, 160, true],
      ["reverbDepth", "3D Reverb Depth (Plate/Room/Hall)", 0, 150, true],
    ]) {
      const box = document.createElement("label");
      box.className = "sp-sl";
      const top = document.createElement("span");
      const name = document.createTextNode(label);
      const valEl = document.createElement("strong");
      valEl.textContent = `${Math.round(studio.settings[key] * 100)}%`;
      top.append(name, valEl);
      const inp = document.createElement("input");
      inp.type = "range";
      inp.min = String(min);
      inp.max = String(max);
      inp.value = String(Math.round(studio.settings[key] * 100));
      inp.addEventListener(isZeroGlitch ? "input" : "change", () => {
        valEl.textContent = `${inp.value}%`;
        studio.updateSetting(key, Number(inp.value) / 100);
      });
      box.append(top, inp);
      sliders.appendChild(box);
      spatialValEls[key] = { inp, valEl };
    }

    const botRow = document.createElement("div");
    botRow.className = "sp-bot-row";
    const orbitLbl = document.createElement("label");
    orbitLbl.className = "chk-row";
    const orbitChk = document.createElement("input");
    orbitChk.type = "checkbox";
    orbitChk.checked = studio.settings.orbitEnabled;
    orbitChk.addEventListener("change", () => studio.updateSetting("orbitEnabled", orbitChk.checked));
    orbitLbl.append(orbitChk, document.createTextNode(" 3D Auto-Orbit (หมุน Arp รอบศีรษะ 360°)"));

    const corrBox = document.createElement("div");
    corrBox.className = "sp-corr";
    const cTop = document.createElement("span");
    cTop.textContent = "Phase Corr";
    corrValEl = document.createElement("strong");
    corrValEl.textContent = "+1.00";
    const cBar = document.createElement("div");
    cBar.className = "sp-corr-bar";
    corrFillEl = document.createElement("div");
    corrFillEl.className = "sp-corr-dot";
    cBar.appendChild(corrFillEl);
    corrBox.append(cTop, cBar, corrValEl);

    botRow.append(orbitLbl, corrBox);
    ctrlCol.append(layLbl, layGrid, sliders, botRow);
    wrap.append(radarCol, ctrlCol);
    spatialEl.appendChild(wrap);
  }

  function syncSpatialControls() {
    for (const b of layoutBtns) {
      b.classList.toggle("active", b.dataset.layout === studio.settings.layout);
    }
    for (const [k, obj] of Object.entries(spatialValEls)) {
      const v = Math.round((studio.settings[k] ?? 0) * 100);
      obj.inp.value = String(v);
      obj.valEl.textContent = `${v}%`;
    }
  }

  /* ================= 3. PATTERN & PIANO ROLL EDITOR ================= */
  function buildEditor() {
    editorEl.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "ed-layout";

    const bar = document.createElement("div");
    bar.className = "ed-toolbar";
    const secLbl = document.createElement("label");
    secLbl.className = "ed-sec-lbl";
    secLbl.textContent = "ท่อน:";
    editSecSel = document.createElement("select");
    editSecSel.className = "ed-sel";
    editSecSel.addEventListener("change", () => {
      activeEditSectionId = editSecSel.value;
      renderEditorContent();
    });
    secLbl.appendChild(editSecSel);

    const tGroup = document.createElement("div");
    tGroup.className = "ed-toggle-grp";
    editTrackBtns = [];
    for (const [id, txt] of [["lead", "เมโลดี้ Lead"], ["bass", "เบส 808"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `ed-tbtn${activeEditTrack === id ? " active" : ""}`;
      b.textContent = txt;
      b.addEventListener("click", () => {
        activeEditTrack = id;
        for (const x of editTrackBtns) x.classList.toggle("active", x === b);
        drawPianoRoll();
      });
      tGroup.appendChild(b);
      editTrackBtns.push(b);
    }

    const actions = document.createElement("div");
    actions.className = "ed-actions";
    const mkBtn = (txt, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn small ghost";
      b.textContent = txt;
      b.addEventListener("click", fn);
      return b;
    };
    actions.append(
      mkBtn("สุ่มกลองใหม่", () => onRemixStem("drums")),
      mkBtn("สุ่มเมโลดี้ใหม่", () => onRemixStem("lead")),
      mkBtn("Oct −", () => transposeActiveTrack(-12)),
      mkBtn("Oct +", () => transposeActiveTrack(12)),
    );

    bar.append(secLbl, tGroup, actions);

    const body = document.createElement("div");
    body.className = "ed-body";

    const drumCard = document.createElement("div");
    drumCard.className = "ed-card";
    const dTitle = document.createElement("div");
    dTitle.className = "dock-sub-lbl";
    dTitle.id = "ed-drum-title";
    dTitle.textContent = "Step Drum Pattern (ห้องแรกของท่อนที่เลือก · คลิกเพื่อแก้สด)";
    drumGridEl = document.createElement("div");
    drumGridEl.className = "ed-drum-grid";
    drumCard.append(dTitle, drumGridEl);

    const rollCard = document.createElement("div");
    rollCard.className = "ed-card";
    const rTitle = document.createElement("div");
    rTitle.className = "dock-sub-lbl";
    rTitle.textContent = "Piano Roll (2 ห้อง · คลิกเพื่อเพิ่ม/ลบโน้ตและฟังเสียงจริง)";
    pianoCanvas = document.createElement("canvas");
    pianoCanvas.width = 620;
    pianoCanvas.height = 176;
    pianoCanvas.className = "ed-piano-canvas";
    pianoCanvas.addEventListener("pointerdown", handlePianoClick);
    rollCard.append(rTitle, pianoCanvas);

    body.append(drumCard, rollCard);
    wrap.append(bar, body);
    editorEl.appendChild(wrap);
  }

  function transposeActiveTrack(semitones) {
    const song = getSong();
    if (!song) return;
    const arr = activeEditTrack === "bass" ? song.bass : song.lead;
    const lo = activeEditTrack === "bass" ? 28 : 52;
    const hi = activeEditTrack === "bass" ? 56 : 88;
    for (const n of arr) {
      n.midi = Math.max(lo, Math.min(hi, n.midi + semitones));
    }
    drawPianoRoll();
    onSongDataMutated();
    studio.hotReloadEvents();
  }

  function getActiveSection() {
    const song = getSong();
    if (!song) return null;
    return song.meta.sections.find((s) => s.id === activeEditSectionId) || song.meta.sections[0];
  }

  function renderEditorContent() {
    const song = getSong();
    if (!song || !editSecSel || !drumGridEl) return;

    editSecSel.innerHTML = "";
    for (const s of song.meta.sections) {
      const o = document.createElement("option");
      o.value = s.id;
      o.textContent = `${s.shortLabel} (Bar ${s.startBar + 1})`;
      if (s.id === activeEditSectionId) o.selected = true;
      editSecSel.appendChild(o);
    }

    const sec = getActiveSection();
    if (!sec) return;
    const stepCount = song.meta.timeSignature === "3/4" || song.meta.timeSignature === "6/8" ? 12 : 16;
    const dTitleEl = editorEl.querySelector("#ed-drum-title");
    if (dTitleEl) dTitleEl.textContent = `${stepCount}-Step Drum Pattern (ห้องแรกของท่อนที่เลือก · คลิกเพื่อแก้สด)`;
    const stepSec = song.meta.secPerBar / stepCount;

    drumGridEl.innerHTML = "";
    for (const dr of DRUM_ROWS) {
      const row = document.createElement("div");
      row.className = "ed-d-row";
      row.style.gridTemplateColumns = `62px repeat(${stepCount}, 1fr)`;
      const lbl = document.createElement("button");
      lbl.type = "button";
      lbl.className = "ed-d-lbl";
      lbl.textContent = dr.label;
      lbl.addEventListener("click", () => studio.triggerLiveDrum(dr.id, 0.85));
      row.appendChild(lbl);

      for (let st = 0; st < stepCount; st++) {
        const tTarget = sec.startSec + st * stepSec;
        const foundIdx = song.drums.findIndex(
          (ev) => ev.type === dr.id && Math.abs(ev.time - tTarget) < stepSec * 0.42,
        );
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `ed-step${st % 4 === 0 ? " beat" : ""}${foundIdx >= 0 ? " on" : ""}`;
        btn.title = `${dr.label} Step ${st + 1}`;
        btn.addEventListener("click", () => {
          const curIdx = song.drums.findIndex(
            (ev) => ev.type === dr.id && Math.abs(ev.time - tTarget) < stepSec * 0.42,
          );
          if (curIdx >= 0) {
            song.drums.splice(curIdx, 1);
            btn.classList.remove("on");
          } else {
            song.drums.push({ type: dr.id, time: tTarget, vel: st % 4 === 0 ? 0.92 : 0.72, pan: dr.id === "chat" ? 0.22 : 0 });
            song.drums.sort((a, b) => a.time - b.time);
            if (dr.id === "kick") {
              song.kickTimes.push(tTarget);
              song.kickTimes.sort((a, b) => a - b);
            }
            btn.classList.add("on");
            studio.triggerLiveDrum(dr.id, 0.85);
          }
          onSongDataMutated();
          studio.hotReloadEvents();
        });
        row.appendChild(btn);
      }
      drumGridEl.appendChild(row);
    }

    drawPianoRoll();
  }

  function getPianoWindow() {
    const song = getSong();
    const sec = getActiveSection();
    if (!song || !sec) return null;
    const startSec = sec.startSec;
    const winDur = song.meta.secPerBar * 2;
    const arr = activeEditTrack === "bass" ? song.bass : song.lead;
    const vis = arr.filter((n) => n.time + n.dur >= startSec && n.time <= startSec + winDur);
    let minMidi = activeEditTrack === "bass" ? 30 : 62;
    let maxMidi = activeEditTrack === "bass" ? 50 : 86;
    if (vis.length) {
      const lo = Math.min(...vis.map((n) => n.midi));
      const hi = Math.max(...vis.map((n) => n.midi));
      const pad = Math.max(2, Math.floor((22 - (hi - lo)) / 2));
      minMidi = Math.max(24, lo - pad);
      maxMidi = Math.min(96, Math.max(minMidi + 16, hi + pad));
    }
    return { song, sec, startSec, winDur, minMidi, maxMidi, rows: maxMidi - minMidi + 1, cols: 32 };
  }

  function handlePianoClick(e) {
    const win = getPianoWindow();
    if (!win || !pianoCanvas) return;
    const rect = pianoCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const keyW = 42;
    const midi = win.maxMidi - Math.floor((y / rect.height) * win.rows);
    if (midi < win.minMidi || midi > win.maxMidi) return;

    if (x < keyW) {
      studio.triggerLiveNote(midi, 0.4, 0.78);
      return;
    }
    const gridW = rect.width - keyW;
    const col = Math.floor(((x - keyW) / gridW) * win.cols);
    const stepDur = win.winDur / win.cols;
    const tTarget = win.startSec + col * stepDur;
    const arr = activeEditTrack === "bass" ? win.song.bass : win.song.lead;
    const hitIdx = arr.findIndex((n) => n.midi === midi && n.time >= tTarget - stepDur * 0.4 && n.time < tTarget + stepDur * 0.8);
    if (hitIdx >= 0) {
      arr.splice(hitIdx, 1);
    } else {
      arr.push({
        time: tTarget,
        dur: stepDur * 2.2,
        midi,
        prevMidi: midi,
        glide: false,
        vel: 0.82,
        vowel: "a",
      });
      studio.triggerLiveNote(midi, 0.35, 0.75);
    }
    drawPianoRoll();
    onSongDataMutated();
    studio.hotReloadEvents();
  }

  function drawPianoRoll() {
    const win = getPianoWindow();
    if (!win || !pianoCanvas) return;
    const w = pianoCanvas.width;
    const h = pianoCanvas.height;
    const g = pianoCanvas.getContext("2d");
    const keyW = 42;
    const gridW = w - keyW;
    const rh = h / win.rows;
    const cw = gridW / win.cols;
    const scalePcs = SCALES[win.song.meta.scale] || SCALES.major;
    const root = win.song.meta.keyRoot || 0;

    g.fillStyle = "#0a0d14";
    g.fillRect(0, 0, w, h);

    for (let r = 0; r < win.rows; r++) {
      const midi = win.maxMidi - r;
      const pc = ((midi - root) % 12 + 12) % 12;
      const inScale = scalePcs.includes(pc);
      const y = r * rh;

      g.fillStyle = inScale ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.35)";
      g.fillRect(keyW, y, gridW, rh);
      g.strokeStyle = "rgba(255,255,255,0.05)";
      g.beginPath(); g.moveTo(keyW, y + rh); g.lineTo(w, y + rh); g.stroke();

      // Piano Key Left
      const isBlack = [1, 3, 6, 8, 10].includes(midi % 12);
      g.fillStyle = isBlack ? "#1e2330" : "#334155";
      g.fillRect(0, y + 0.5, keyW - 2, rh - 1);
      if (midi % 12 === 0 || midi === win.maxMidi || midi === win.minMidi) {
        g.fillStyle = "#e2e8f0";
        g.font = "600 8px monospace";
        g.fillText(`${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`, 4, y + rh - 1);
      }
    }

    for (let c = 0; c <= win.cols; c++) {
      const x = keyW + c * cw;
      g.strokeStyle = c % 16 === 0 ? "rgba(249,115,22,0.45)" : c % 4 === 0 ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.06)";
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }

    const arr = activeEditTrack === "bass" ? win.song.bass : win.song.lead;
    const color = activeEditTrack === "bass" ? "#818cf8" : "#f43f5e";
    for (const n of arr) {
      if (n.time + n.dur < win.startSec || n.time > win.startSec + win.winDur) continue;
      if (n.midi < win.minMidi || n.midi > win.maxMidi) continue;
      const x = keyW + ((n.time - win.startSec) / win.winDur) * gridW;
      const nw = Math.max(4, (n.dur / win.winDur) * gridW - 1);
      const r = win.maxMidi - n.midi;
      g.fillStyle = color;
      g.beginPath();
      g.roundRect(x, r * rh + 1, nw, Math.max(4, rh - 2), 2);
      g.fill();
    }
  }

  /* ================= 4. LIVE PADS & SMART CHORDS ================= */
  function buildPads() {
    padsEl.innerHTML = "";
    const outer = document.createElement("div");
    outer.className = "pad-outer";

    // Hardware Web MIDI + Live Quantized Recording Bar
    const midiBar = document.createElement("div");
    midiBar.className = "midi-bar";

    midiBadgeEl = document.createElement("span");
    midiBadgeEl.className = "pill";
    midiBadgeEl.textContent = "🎹 Web MIDI: Ready";

    midiDevSel = document.createElement("select");
    midiDevSel.className = "ed-select tiny";
    midiDevSel.innerHTML = `<option value="all">All MIDI Inputs</option>`;
    midiDevSel.addEventListener("change", () => onMidiSelect?.(midiDevSel.value));

    padRecBtn = document.createElement("button");
    padRecBtn.type = "button";
    padRecBtn.className = "btn ghost tiny";
    padRecBtn.textContent = "● Record Live MIDI/Pads";
    padRecBtn.addEventListener("click", () => onRecToggle?.());

    const cfg = getLiveRecConfig?.() || { quantize: 0.85, gridDiv: 4 };
    const qLbl = document.createElement("label");
    qLbl.className = "arr-slider";
    qLbl.innerHTML = `<span class="tiny-lbl">Quantize <em>${Math.round(cfg.quantize * 100)}%</em></span>`;
    const qIn = document.createElement("input");
    qIn.type = "range"; qIn.min = "50"; qIn.max = "100"; qIn.step = "5"; qIn.value = String(Math.round(cfg.quantize * 100));
    qIn.addEventListener("input", () => {
      qLbl.querySelector("em").textContent = `${qIn.value}%`;
      if (getLiveRecConfig) getLiveRecConfig().quantize = Number(qIn.value) / 100;
    });
    qLbl.appendChild(qIn);

    const gSel = document.createElement("select");
    gSel.className = "ed-select tiny";
    for (const [v, t] of [[2, "Grid 1/8"], [4, "Grid 1/16"], [6, "Grid 1/16T"]]) {
      const o = document.createElement("option"); o.value = String(v); o.textContent = t;
      if (cfg.gridDiv === v) o.selected = true;
      gSel.appendChild(o);
    }
    gSel.addEventListener("change", () => {
      if (getLiveRecConfig) getLiveRecConfig().gridDiv = Number(gSel.value);
    });

    midiBar.append(midiBadgeEl, midiDevSel, padRecBtn, qLbl, gSel);

    const wrap = document.createElement("div");
    wrap.className = "pad-layout";

    const drumSec = document.createElement("div");
    drumSec.className = "pad-group";
    const dLbl = document.createElement("div");
    dLbl.className = "dock-sub-lbl";
    dLbl.textContent = "Drum Pads (คีย์บอร์ด Q W E R / A S D F)";
    const dGrid = document.createElement("div");
    dGrid.className = "pad-drum-grid";
    for (const p of DRUM_PADS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pad-btn";
      b.dataset.key = p.key.toLowerCase();
      b.style.setProperty("--pad-color", p.color);
      b.innerHTML = `<strong>${p.label}</strong><span>${p.key}</span>`;
      b.addEventListener("pointerdown", () => {
        b.classList.add("hit");
        studio.triggerLiveDrum(p.type, 0.9);
        onLiveDrumHit?.(p.type, 0.9);
        setTimeout(() => b.classList.remove("hit"), 120);
      });
      dGrid.appendChild(b);
    }
    drumSec.append(dLbl, dGrid);

    const chordSec = document.createElement("div");
    chordSec.className = "pad-group";
    const cLbl = document.createElement("div");
    cLbl.className = "dock-sub-lbl";
    cLbl.textContent = "Smart Diatonic Chords ตามคีย์เพลง (คีย์ 1–8)";
    smartChordsEl = document.createElement("div");
    smartChordsEl.className = "pad-chord-grid";
    chordSec.append(cLbl, smartChordsEl);

    const keySec = document.createElement("div");
    keySec.className = "pad-group";
    const kLbl = document.createElement("div");
    kLbl.className = "dock-sub-lbl";
    kLbl.textContent = "Live Synth Keys (คีย์ Z–M)";
    const kGrid = document.createElement("div");
    kGrid.className = "pad-key-grid";
    for (const k of LIVE_KEYS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pad-key-btn";
      b.dataset.key = k.key.toLowerCase();
      b.innerHTML = `<strong>${k.label}</strong><span>${k.key}</span>`;
      b.addEventListener("pointerdown", () => {
        const root = getSong()?.meta.keyRoot ?? 0;
        const midi = 60 + root + k.off;
        b.classList.add("hit");
        studio.triggerLiveNote(midi, 0.5, 0.78);
        onLiveNoteHit?.(midi, 0.78);
        setTimeout(() => b.classList.remove("hit"), 160);
      });
      kGrid.appendChild(b);
    }
    keySec.append(kLbl, kGrid);

    wrap.append(drumSec, chordSec, keySec);
    outer.append(midiBar, wrap);
    padsEl.appendChild(outer);
  }

  function renderSmartChords() {
    const song = getSong();
    if (!song || !smartChordsEl) return;
    smartChordsEl.innerHTML = "";
    const root = song.meta.keyRoot || 0;
    const isMinor = song.meta.scale === "minor";
    const scale = isMinor ? SCALES.minor : SCALES.major;
    const romans = isMinor ? ["i", "ii°", "III", "iv", "v", "VI", "VII", "i9"] : ["I", "ii", "iii", "IV", "V", "vi", "vii°", "Imaj9"];

    scale.concat([scale[0]]).slice(0, 8).forEach((deg, idx) => {
      const chordPcs = [
        scale[idx % scale.length],
        scale[(idx + 2) % scale.length],
        scale[(idx + 4) % scale.length],
        scale[(idx + 6) % scale.length],
      ];
      const midis = chordPcs.map((s, k) => 60 + root + s + (k > 0 && s < chordPcs[0] ? 12 : 0));
      const qual = isMinor
        ? idx === 1 ? "m7b5" : [0, 3, 4].includes(idx) ? "m7" : idx === 7 ? "m9" : "maj7"
        : idx === 6 ? "m7b5" : [1, 2, 5].includes(idx) ? "m7" : idx === 4 ? "7" : idx === 7 ? "maj9" : "maj7";
      const chName = `${NOTE_NAMES[(root + deg) % 12]}${qual}`;

      const b = document.createElement("button");
      b.type = "button";
      b.className = "pad-chord-btn";
      b.dataset.key = String(idx + 1);
      b.innerHTML = `<strong>${romans[idx]}</strong><span>${chName}</span><em>${idx + 1}</em>`;
      b.addEventListener("pointerdown", () => {
        b.classList.add("hit");
        studio.triggerLiveChord(midis, 1.0, 0.58);
        setTimeout(() => b.classList.remove("hit"), 180);
      });
      smartChordsEl.appendChild(b);
    });
  }

  /* ================= LIVE VISUAL ANIMATION TICK ================= */
  function drawSpectrum() {
    if (!spectrumCanvas) return;
    const g = spectrumCanvas.getContext("2d");
    const w = spectrumCanvas.width;
    const h = spectrumCanvas.height;
    g.fillStyle = "#0a0d14";
    g.fillRect(0, 0, w, h);

    studio.getSpectrumBytes(freqData);
    const bars = 48;
    const gap = 2;
    const bw = (w - gap * (bars - 1)) / bars;
    for (let i = 0; i < bars; i++) {
      const v = freqData[i] / 255;
      const bh = Math.max(2, v * (h - 10));
      const grad = g.createLinearGradient(0, h - bh, 0, h);
      grad.addColorStop(0, studio.playing ? "#f97316" : "#475569");
      grad.addColorStop(0.55, studio.playing ? "#38bdf8" : "#334155");
      grad.addColorStop(1, studio.playing ? "#10b981" : "#1e293b");
      g.fillStyle = grad;
      g.fillRect(i * (bw + gap), h - bh, bw, bh);
    }
  }

  function drawRadar(curTime) {
    if (!radarCanvas) return;
    const song = getSong();
    const g = radarCanvas.getContext("2d");
    const w = radarCanvas.width;
    const cx = w / 2;
    const cy = w / 2;
    const maxR = cx - 22;

    g.fillStyle = "#0a0d14";
    g.fillRect(0, 0, w, w);

    g.strokeStyle = "rgba(148, 163, 184, 0.16)";
    g.lineWidth = 1;
    for (const r of [maxR * 0.35, maxR * 0.68, maxR]) {
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    }
    g.beginPath(); g.moveTo(cx, 12); g.lineTo(cx, w - 12); g.moveTo(12, cy); g.lineTo(w - 12, cy); g.stroke();

    // Axis labels
    g.fillStyle = "rgba(148,163,184,0.55)";
    g.font = "600 9px system-ui, sans-serif";
    g.fillText("FRONT", cx - 15, 11);
    g.fillText("REAR", cx - 12, w - 4);
    g.fillText("L", 4, cy + 3);
    g.fillText("R", w - 11, cy + 3);

    // Listener head
    g.fillStyle = "#f1f5f9";
    g.beginPath(); g.arc(cx, cy, 5.5, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(249,115,22,0.7)";
    g.beginPath(); g.arc(cx, cy, 9, -Math.PI * 0.75, -Math.PI * 0.25); g.stroke();

    if (!song) return;
    const sel = getSelectedStem();

    // Orbit ring preview
    if (studio.settings.orbitEnabled) {
      g.setLineDash([3, 4]);
      g.strokeStyle = "rgba(34,211,238,0.28)";
      g.beginPath(); g.arc(cx, cy, (2.2 / 3.0) * maxR, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
    }

    for (const sm of STEMS_META) {
      const ov = studio.settings.stemOverrides[sm.id] || {};
      const def = song.meta.spatialMap[sm.id] || { x: 0, z: 0 };
      let x = ov.x ?? def.x;
      let z = ov.z ?? def.z;
      if (sm.id === "arp" && studio.settings.orbitEnabled && studio.playing) {
        const ang = (curTime * 1.15) % (Math.PI * 2);
        x = Math.sin(ang) * 2.2;
        z = -Math.cos(ang) * 2.2;
      }
      const px = cx + (x / 3.0) * maxR;
      const py = cy + (z / 3.0) * maxR;

      if (sm.id === sel || sm.id === draggingStemId) {
        g.strokeStyle = "#ffffff";
        g.lineWidth = 2;
        g.beginPath(); g.arc(px, py, 10, 0, Math.PI * 2); g.stroke();
        g.lineWidth = 1;
      }
      g.fillStyle = sm.color;
      g.beginPath(); g.arc(px, py, sm.id === "lead" || sm.id === "drums" ? 6.5 : 5.5, 0, Math.PI * 2); g.fill();
      g.font = "700 9px system-ui, sans-serif";
      const lblOff =
        sm.id === "drums" ? [9, -6]
        : sm.id === "lead" ? [-34, -2]
        : sm.id === "bass" ? [9, 9]
        : sm.id === "keys" ? [-34, 3]
        : sm.id === "pads" ? [9, 4]
        : [9, 3];
      const tx = Math.max(4, Math.min(w - 30, px + lblOff[0]));
      const ty = Math.max(14, Math.min(w - 8, py + lblOff[1]));
      g.fillStyle = "rgba(10, 13, 20, 0.85)";
      g.fillRect(tx - 2, ty - 8, sm.short.length * 6 + 4, 10);
      g.fillStyle = "#f1f5f9";
      g.fillText(sm.short, tx, ty);
    }
  }

  function updateMeters(curTime, levels, masterMeters) {
    for (const [id, ref] of stripRefs.entries()) {
      const lv = levels?.[id] || 0;
      ref.meterFill.style.height = `${Math.round(lv * 100)}%`;
    }
    if (masterMeterL && masterMeterR) {
      masterMeterL.style.height = `${Math.round((masterMeters?.left || 0) * 100)}%`;
      masterMeterR.style.height = `${Math.round((masterMeters?.right || 0) * 100)}%`;
    }
    if (corrFillEl && corrValEl) {
      const c = masterMeters?.corr ?? 1;
      corrValEl.textContent = `${c >= 0 ? "+" : ""}${c.toFixed(2)}`;
      corrFillEl.style.left = `${((c + 1) / 2) * 100}%`;
    }
    drawSpectrum();
    drawRadar(curTime);
  }

  function triggerKeyboardShortcut(keyLower) {
    if (!padsEl.closest(".dock-pane")?.classList.contains("active")) return false;
    const el = padsEl.querySelector(`[data-key="${keyLower}"]`);
    if (el) {
      el.dispatchEvent(new PointerEvent("pointerdown"));
      return true;
    }
    return false;
  }

  buildMixer();
  buildSpatial();
  buildEditor();
  buildPads();

  return {
    setSong(song) {
      if (song && !song.meta.sections.some((s) => s.id === activeEditSectionId)) {
        activeEditSectionId = song.meta.sections[0]?.id || "intro";
      }
      syncMixerControls();
      syncSpatialControls();
      renderEditorContent();
      renderSmartChords();
    },
    syncMixerControls,
    syncSpatialControls,
    updateMeters,
    triggerKeyboardShortcut,
    syncMidiState({ supported, connected, devices = [] }) {
      if (midiBadgeEl) {
        midiBadgeEl.className = `pill${connected ? " ok" : ""}`;
        midiBadgeEl.textContent = !supported ? "🎹 Web MIDI: ไม่รองรับ" : connected ? `🎹 MIDI Connected (${devices.length})` : "🎹 Web MIDI: No Device";
      }
      if (midiDevSel) {
        midiDevSel.innerHTML = `<option value="all">All MIDI Inputs (${devices.length})</option>` +
          devices.map((d) => `<option value="${d.id}">${d.name}</option>`).join("");
      }
    },
    syncLiveRecState(armed) {
      if (padRecBtn) {
        padRecBtn.textContent = armed ? "■ Stop Live Rec" : "● Record Live MIDI/Pads";
        padRecBtn.className = `btn ${armed ? "danger" : "ghost"} tiny`;
      }
    },
    syncMasterPreset(id) {
      if (masterPresetSel) masterPresetSel.value = id;
    },
    syncRefAbState() {
      if (refAbBtn) {
        const on = Boolean(studio.settings.referenceABActive && studio.refTrack);
        refAbBtn.disabled = !studio.refTrack;
        refAbBtn.textContent = on ? "A/B: REF (B)" : "A/B: MIX (A)";
        refAbBtn.classList.toggle("active-warn", on);
      }
    },
    refreshEditor() {
      renderEditorContent();
    },
  };
}
