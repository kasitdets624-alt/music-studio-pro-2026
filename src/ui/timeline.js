// Multitrack Arrangement Timeline (Suno Studio 2.0 + BandLab Studio + Ableton Arranger style)
// - 10 Stems: 4 SF3 Real Stems + DSP + Vocal Mic Takes + Imported User Audio/Sample (Drag & Drop supported!)
// - Expandable Arranger Controls (Reorder / Add / Duplicate / Delete sections, Drop Silence, Final Chorus Key Modulation, Tempo Ramp, Groove Feel, Acoustic Kit Blend)
// - Expandable Timeline Automation Lane (Filter Cutoff, Reverb Throw, Volume, Pan, Tape Stop / Beat Repeat / Glitch)

import { STEMS_META } from "../audio/spatial-studio.js";
import { GROOVE_FEELS, SECTION_TEMPLATES } from "../composer/composer-2026.js";

const AUTO_MODES = [
  { id: "filterCutoff", label: "Filter Cutoff (Hz)", min: 200, max: 19500, def: 19500, color: "#38bdf8" },
  { id: "reverbThrow", label: "Reverb Throw (%)", min: 0, max: 1, def: 0, color: "#c084fc" },
  { id: "volume", label: "Stem Volume (%)", min: 0, max: 1.5, def: 1, color: "#10b981" },
  { id: "pan", label: "Stem Pan (L↔R)", min: -1, max: 1, def: 0, color: "#f59e0b" },
  { id: "fxPerformance", label: "FX: Tape Stop / Repeat / Glitch", min: 0, max: 1, def: 0, color: "#f43f5e" },
];

export function createTimelineView({
  rootEl,
  studio,
  onSelectStem,
  onSeek,
  onSectionLoop,
  getSelectedStem,
  onArrangeChange,
  onAutomationChange,
  onDropAudioFile,
}) {
  let currentSong = null;
  let zoom = 1.0;
  let isScrubbing = false;
  let headerRows = new Map();
  let rulerEl = null;
  let chordStripEl = null;
  let scrollEl = null;
  let stageEl = null;
  let canvas = null;
  let playheadEl = null;
  let loopShadeEl = null;
  let lastCurSecId = null;

  // Arranger & Automation UI State
  let arrangerOpen = false;
  let arrangerBarEl = null;
  let autoOpen = false;
  let autoMode = "filterCutoff";
  let fxBrushType = "tapeStop";
  let autoBarEl = null;
  let autoCanvas = null;
  let autoStageWrap = null;
  let draggingPtIdx = -1;

  const LANE_H = 38;

  function getActiveAutoArray() {
    if (!currentSong) return [];
    if (!currentSong.automation) {
      currentSong.automation = { filterCutoff: [], reverbThrow: [], volume: {}, pan: {}, fxPerformance: [] };
    }
    const a = currentSong.automation;
    const stem = getSelectedStem();
    if (autoMode === "volume") {
      if (!a.volume[stem]) a.volume[stem] = [];
      return a.volume[stem];
    }
    if (autoMode === "pan") {
      if (!a.pan[stem]) a.pan[stem] = [];
      return a.pan[stem];
    }
    if (!Array.isArray(a[autoMode])) a[autoMode] = [];
    return a[autoMode];
  }

  function renderStructure() {
    rootEl.innerHTML = "";
    const outer = document.createElement("div");
    outer.className = "tl-outer";

    // Collapsible Arranger Control Bar
    arrangerBarEl = document.createElement("div");
    arrangerBarEl.className = "arr-bar hidden";

    // Collapsible Automation Toolbar
    autoBarEl = document.createElement("div");
    autoBarEl.className = "auto-bar hidden";

    const wrap = document.createElement("div");
    wrap.className = "tl-wrap";

    // Drag & Drop Audio File onto Timeline
    wrap.addEventListener("dragover", (e) => {
      e.preventDefault();
      wrap.classList.add("drag-over");
    });
    wrap.addEventListener("dragleave", () => wrap.classList.remove("drag-over"));
    wrap.addEventListener("drop", async (e) => {
      e.preventDefault();
      wrap.classList.remove("drag-over");
      const file = e.dataTransfer?.files?.[0];
      if (file && onDropAudioFile) onDropAudioFile(file);
    });

    // Top-left zoom + Arranger/Automation toggle corner
    const headCol = document.createElement("div");
    headCol.className = "tl-headers";

    const corner = document.createElement("div");
    corner.className = "tl-corner";
    const zLbl = document.createElement("span");
    zLbl.className = "tl-corner-lbl";
    zLbl.textContent = "10 แทร็ก";

    const zBtns = document.createElement("div");
    zBtns.className = "tl-zoom-btns";

    const arrTog = document.createElement("button");
    arrTog.type = "button";
    arrTog.className = "tl-zbtn";
    arrTog.textContent = "Arranger";
    arrTog.title = "เปิด/ปิดแผงจัดเรียงท่อนเพลง (Drop Silence / Key Change / Groove / Tempo Ramp)";
    arrTog.addEventListener("click", () => {
      arrangerOpen = !arrangerOpen;
      arrTog.classList.toggle("active", arrangerOpen);
      arrangerBarEl.classList.toggle("hidden", !arrangerOpen);
      if (arrangerOpen) renderArrangerBar();
    });

    const autoTog = document.createElement("button");
    autoTog.type = "button";
    autoTog.className = "tl-zbtn";
    autoTog.textContent = "Auto";
    autoTog.title = "เปิด/ปิด Automation Lanes (Filter, Volume, Pan, Reverb Throw, Tape Stop / Glitch)";
    autoTog.addEventListener("click", () => {
      autoOpen = !autoOpen;
      autoTog.classList.toggle("active", autoOpen);
      autoBarEl.classList.toggle("hidden", !autoOpen);
      autoStageWrap?.classList.toggle("hidden", !autoOpen);
      if (autoOpen) {
        renderAutoToolbar();
        drawAutoCanvas();
      }
    });

    zBtns.append(arrTog, autoTog);
    for (const [val, txt] of [[1, "Fit"], [1.8, "1.8×"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `tl-zbtn zscale${zoom === val ? " active" : ""}`;
      b.textContent = txt;
      b.addEventListener("click", () => {
        zoom = val;
        for (const x of zBtns.querySelectorAll(".zscale")) x.classList.toggle("active", x === b);
        drawCanvas();
        if (autoOpen) drawAutoCanvas();
      });
      zBtns.appendChild(b);
    }
    corner.append(zLbl, zBtns);
    headCol.appendChild(corner);

    const chordHdr = document.createElement("div");
    chordHdr.className = "tl-chord-hdr";
    chordHdr.textContent = "CHORDS";
    headCol.appendChild(chordHdr);

    headerRows = new Map();
    for (const sm of STEMS_META) {
      const row = document.createElement("div");
      row.className = `tl-hdr-row${getSelectedStem() === sm.id ? " selected" : ""}`;
      row.dataset.stemId = sm.id;
      row.style.setProperty("--stem-color", sm.color);
      row.style.height = `${LANE_H}px`;

      const accent = document.createElement("span");
      accent.className = "tl-hdr-accent";

      const info = document.createElement("div");
      info.className = "tl-hdr-info";
      const top = document.createElement("div");
      top.className = "tl-hdr-top";
      const name = document.createElement("span");
      name.className = "tl-hdr-name";
      name.textContent = `${sm.icon} ${sm.label}`;

      const ms = document.createElement("div");
      ms.className = "tl-hdr-ms";
      const mBtn = document.createElement("button");
      mBtn.type = "button";
      mBtn.className = "led-btn mute";
      mBtn.textContent = "M";
      mBtn.title = `ปิดเสียง ${sm.label}`;
      mBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const ov = studio.settings.stemOverrides[sm.id] || {};
        studio.updateStemOverride(sm.id, { muted: !ov.muted });
        syncControls();
      });

      const sBtn = document.createElement("button");
      sBtn.type = "button";
      sBtn.className = "led-btn solo";
      sBtn.textContent = "S";
      sBtn.title = `ฟังเดี่ยว ${sm.label}`;
      sBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const ov = studio.settings.stemOverrides[sm.id] || {};
        studio.updateStemOverride(sm.id, { solo: !ov.solo });
        syncControls();
      });
      ms.append(mBtn, sBtn);
      top.append(name, ms);

      const bot = document.createElement("div");
      bot.className = "tl-hdr-bot";
      const vol = document.createElement("input");
      vol.type = "range";
      vol.className = "tl-vol";
      vol.min = "0";
      vol.max = "150";
      vol.value = "100";
      vol.title = `ระดับเสียง ${sm.label}`;
      vol.addEventListener("click", (e) => e.stopPropagation());
      vol.addEventListener("input", () => {
        studio.updateStemOverride(sm.id, { gain: Number(vol.value) / 100 });
      });

      const meterTrack = document.createElement("div");
      meterTrack.className = "tl-meter";
      const meterFill = document.createElement("div");
      meterFill.className = "tl-meter-fill";
      meterTrack.appendChild(meterFill);

      bot.append(vol, meterTrack);
      info.append(top, bot);
      row.append(accent, info);

      row.addEventListener("click", () => {
        onSelectStem(sm.id);
        syncSelected();
        drawCanvas();
        if (autoOpen) drawAutoCanvas();
      });

      headCol.appendChild(row);
      headerRows.set(sm.id, { row, mBtn, sBtn, vol, meterFill });
    }

    // Right scrollable multitrack stage
    scrollEl = document.createElement("div");
    scrollEl.className = "tl-scroll";
    stageEl = document.createElement("div");
    stageEl.className = "tl-stage";

    rulerEl = document.createElement("div");
    rulerEl.className = "tl-ruler";

    chordStripEl = document.createElement("div");
    chordStripEl.className = "tl-chords";

    // Expandable Automation Lane Canvas right below Chord strip
    autoStageWrap = document.createElement("div");
    autoStageWrap.className = "tl-auto-wrap hidden";
    autoCanvas = document.createElement("canvas");
    autoCanvas.className = "tl-auto-canvas";
    autoStageWrap.appendChild(autoCanvas);
    bindAutoCanvasEvents();

    const lanesBox = document.createElement("div");
    lanesBox.className = "tl-lanes";
    canvas = document.createElement("canvas");
    canvas.className = "tl-canvas";
    loopShadeEl = document.createElement("div");
    loopShadeEl.className = "tl-loop-shade hidden";
    playheadEl = document.createElement("div");
    playheadEl.className = "tl-playhead";
    lanesBox.append(canvas, loopShadeEl, playheadEl);

    const scrubTo = (clientX) => {
      if (!currentSong) return;
      const rect = lanesBox.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      onSeek(frac * currentSong.meta.durationSec);
    };
    lanesBox.addEventListener("pointerdown", (e) => {
      isScrubbing = true;
      lanesBox.setPointerCapture(e.pointerId);
      scrubTo(e.clientX);
    });
    lanesBox.addEventListener("pointermove", (e) => {
      if (isScrubbing) scrubTo(e.clientX);
    });
    lanesBox.addEventListener("pointerup", () => { isScrubbing = false; });
    lanesBox.addEventListener("pointercancel", () => { isScrubbing = false; });

    stageEl.append(rulerEl, chordStripEl, autoStageWrap, lanesBox);
    scrollEl.appendChild(stageEl);
    wrap.append(headCol, scrollEl);
    outer.append(arrangerBarEl, autoBarEl, wrap);
    rootEl.appendChild(outer);
  }

  /* ================= ARRANGER CONTROL BAR ================= */
  function renderArrangerBar() {
    if (!arrangerBarEl || !currentSong) return;
    const m = currentSong.meta;
    const secs = (m.sectionTemplates || []).map((s) => ({ ...s }));
    arrangerBarEl.innerHTML = "";

    const row1 = document.createElement("div");
    row1.className = "arr-row";
    const lbl = document.createElement("span");
    lbl.className = "tiny-lbl";
    lbl.textContent = "Arranger Sections:";
    row1.appendChild(lbl);

    secs.forEach((s, idx) => {
      const pill = document.createElement("div");
      pill.className = "arr-pill";
      pill.style.setProperty("--sec-color", s.color || "#3b82f6");

      const mvL = document.createElement("button");
      mvL.type = "button"; mvL.className = "arr-ico"; mvL.textContent = "◀"; mvL.disabled = idx === 0;
      mvL.title = "ย้ายไปทางซ้าย";
      mvL.addEventListener("click", () => {
        const next = secs.slice();
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        onArrangeChange?.({ sections: next }, "Reorder Section");
      });

      const nm = document.createElement("span");
      nm.textContent = `${s.label} (${s.bars}b)`;

      const mvR = document.createElement("button");
      mvR.type = "button"; mvR.className = "arr-ico"; mvR.textContent = "▶"; mvR.disabled = idx === secs.length - 1;
      mvR.title = "ย้ายไปทางขวา";
      mvR.addEventListener("click", () => {
        const next = secs.slice();
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        onArrangeChange?.({ sections: next }, "Reorder Section");
      });

      const dup = document.createElement("button");
      dup.type = "button"; dup.className = "arr-ico"; dup.textContent = "⧉"; dup.title = "ทำซ้ำท่อนนี้";
      dup.addEventListener("click", () => {
        const next = secs.slice();
        next.splice(idx + 1, 0, { ...s, id: `${s.progKey || "sec"}_${Date.now().toString(36)}` });
        onArrangeChange?.({ sections: next }, "Duplicate Section");
      });

      const del = document.createElement("button");
      del.type = "button"; del.className = "arr-ico"; del.textContent = "✕"; del.disabled = secs.length <= 1;
      del.title = "ลบท่อนนี้";
      del.addEventListener("click", () => {
        const next = secs.filter((_, i) => i !== idx);
        onArrangeChange?.({ sections: next }, "Delete Section");
      });

      pill.append(mvL, nm, mvR, dup, del);
      row1.appendChild(pill);
    });

    const addSel = document.createElement("select");
    addSel.className = "ed-select tiny";
    addSel.innerHTML = `<option value="">+ เพิ่มท่อน...</option>` +
      Object.entries(SECTION_TEMPLATES).map(([k, v]) => `<option value="${k}">+ ${v.label} (${v.bars}b)</option>`).join("");
    addSel.addEventListener("change", () => {
      const k = addSel.value;
      if (!k || !SECTION_TEMPLATES[k]) return;
      const tpl = SECTION_TEMPLATES[k];
      const next = [...secs, { ...tpl, id: `${k}_${Date.now().toString(36)}` }];
      onArrangeChange?.({ sections: next }, `Add ${tpl.label}`);
    });
    row1.appendChild(addSel);

    // Row 2: Musicality & Realism Controls (Drop Silence, Key Change, Tempo Ramp, Groove Feel, Acoustic Kit Blend)
    const row2 = document.createElement("div");
    row2.className = "arr-row";

    const dropBtn = document.createElement("button");
    dropBtn.type = "button";
    dropBtn.className = `btn ghost tiny${m.dropSilence ? " active-pill" : ""}`;
    dropBtn.textContent = m.dropSilence ? "🔇 Drop Silence ON" : "🔇 Drop Silence Off";
    dropBtn.title = "ตัดเสียงเงียบก่อนเข้าฮุก 1.5 จังหวะเพื่อความกระแทก";
    dropBtn.addEventListener("click", () => onArrangeChange?.({ dropSilence: !m.dropSilence }, "Toggle Drop Silence"));

    const modSel = document.createElement("select");
    modSel.className = "ed-select tiny";
    for (const [v, t] of [[0, "Key Mod: Off"], [1, "Final Chorus +1 st"], [2, "Final Chorus +2 st"]]) {
      const o = document.createElement("option"); o.value = String(v); o.textContent = t;
      if ((m.keyModulation || 0) === v) o.selected = true;
      modSel.appendChild(o);
    }
    modSel.addEventListener("change", () => onArrangeChange?.({ keyModulation: Number(modSel.value) }, "Key Modulation"));

    const rampSel = document.createElement("select");
    rampSel.className = "ed-select tiny";
    for (const [v, t] of [["none", "Tempo Ramp: Off"], ["outroRitard", "Outro Ritardando (−16%)"], ["bridgeAccel", "Bridge Accelerando (+8%)"]]) {
      const o = document.createElement("option"); o.value = v; o.textContent = t;
      if ((m.tempoRamp || "none") === v) o.selected = true;
      rampSel.appendChild(o);
    }
    rampSel.addEventListener("change", () => onArrangeChange?.({ tempoRamp: rampSel.value }, "Tempo Ramp"));

    const grvSel = document.createElement("select");
    grvSel.className = "ed-select tiny";
    for (const g of GROOVE_FEELS) {
      const o = document.createElement("option"); o.value = g.id; o.textContent = `Groove: ${g.label}`;
      if ((m.grooveFeel || "tight") === g.id) o.selected = true;
      grvSel.appendChild(o);
    }
    grvSel.addEventListener("change", () => onArrangeChange?.({ grooveFeel: grvSel.value }, "Groove Humanize"));

    const acWrap = document.createElement("label");
    acWrap.className = "arr-slider";
    acWrap.innerHTML = `<span class="tiny-lbl">🥁 SF3 Acoustic Kit <em>${Math.round((studio.settings.acousticDrumBlend ?? 0.35) * 100)}%</em></span>`;
    const acIn = document.createElement("input");
    acIn.type = "range"; acIn.min = "0"; acIn.max = "100"; acIn.value = String(Math.round((studio.settings.acousticDrumBlend ?? 0.35) * 100));
    acIn.addEventListener("input", () => {
      acWrap.querySelector("em").textContent = `${acIn.value}%`;
      studio.updateSetting("acousticDrumBlend", Number(acIn.value) / 100);
    });
    acWrap.appendChild(acIn);

    row2.append(dropBtn, modSel, rampSel, grvSel, acWrap);
    arrangerBarEl.append(row1, row2);
  }

  /* ================= AUTOMATION LANE TOOLBAR & CANVAS ================= */
  function renderAutoToolbar() {
    if (!autoBarEl) return;
    autoBarEl.innerHTML = "";
    const lbl = document.createElement("span");
    lbl.className = "tiny-lbl";
    lbl.textContent = "Automation Lane:";

    const sel = document.createElement("select");
    sel.className = "ed-select tiny";
    for (const am of AUTO_MODES) {
      const o = document.createElement("option");
      o.value = am.id;
      o.textContent = am.label;
      if (am.id === autoMode) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => {
      autoMode = sel.value;
      renderAutoToolbar();
      drawAutoCanvas();
    });

    autoBarEl.append(lbl, sel);

    if (autoMode === "fxPerformance") {
      const fxSel = document.createElement("select");
      fxSel.className = "ed-select tiny";
      for (const [v, t] of [["tapeStop", "Tape Stop"], ["beatRepeat", "Beat Repeat (1/16)"], ["glitch", "Glitch Stutter"]]) {
        const o = document.createElement("option"); o.value = v; o.textContent = `Brush: ${t}`;
        if (fxBrushType === v) o.selected = true;
        fxSel.appendChild(o);
      }
      fxSel.addEventListener("change", () => { fxBrushType = fxSel.value; });
      autoBarEl.appendChild(fxSel);
    }

    const presetBtn = document.createElement("button");
    presetBtn.type = "button";
    presetBtn.className = "btn ghost tiny";
    presetBtn.textContent = "✨ เติม Preset อัตโนมัติ";
    presetBtn.addEventListener("click", () => {
      if (!currentSong) return;
      const m = currentSong.meta;
      const pre = m.sections.find((s) => s.id.startsWith("pre")) || m.sections[1] || m.sections[0];
      const ch = m.sections.find((s) => (s.id || "").includes("chorus")) || m.sections[2] || m.sections[0];
      if (autoMode === "filterCutoff") {
        currentSong.automation.filterCutoff = [
          { time: 0, value: 1400 },
          { time: Math.max(1, pre.startSec), value: 2400 },
          { time: Math.max(2, ch.startSec - 0.1), value: 19500 },
          { time: m.durationSec - 6, value: 19500 },
          { time: m.durationSec - 1, value: 900 },
        ];
      } else if (autoMode === "reverbThrow") {
        currentSong.automation.reverbThrow = [
          { time: 0, value: 0 },
          { time: Math.max(0.5, ch.startSec - 1.2), value: 0 },
          { time: Math.max(1, ch.startSec - 0.15), value: 0.92 },
          { time: ch.startSec + 0.6, value: 0.05 },
        ];
      } else if (autoMode === "fxPerformance") {
        const spb = 60 / m.bpm;
        currentSong.automation.fxPerformance = [
          { time: Math.max(0.5, ch.startSec - spb), dur: spb, type: "tapeStop" },
          { time: Math.max(1, ch.endSec - spb), dur: spb, type: "beatRepeat" },
        ];
      } else {
        const arr = getActiveAutoArray();
        arr.length = 0;
        const spec = AUTO_MODES.find((x) => x.id === autoMode);
        arr.push(
          { time: 0, value: spec.def },
          { time: ch.startSec, value: autoMode === "pan" ? -0.65 : 1.25 },
          { time: ch.endSec, value: autoMode === "pan" ? 0.65 : 0.95 },
        );
      }
      studio.hotReloadEvents();
      onAutomationChange?.("Automation Preset");
      drawAutoCanvas();
      drawCanvas();
    });

    const clrBtn = document.createElement("button");
    clrBtn.type = "button";
    clrBtn.className = "btn ghost tiny";
    clrBtn.textContent = "ล้างเส้นนี้";
    clrBtn.addEventListener("click", () => {
      const arr = getActiveAutoArray();
      arr.length = 0;
      studio.hotReloadEvents();
      onAutomationChange?.("Clear Automation");
      drawAutoCanvas();
      drawCanvas();
    });

    const hint = document.createElement("span");
    hint.className = "tiny-lbl";
    hint.textContent = autoMode === "fxPerformance"
      ? "คลิกวาง FX Block · ดับเบิลคลิกลบ"
      : "คลิกเพิ่มจุด · ลากปรับค่า · ดับเบิลคลิกลบจุด";

    autoBarEl.append(presetBtn, clrBtn, hint);
  }

  function bindAutoCanvasEvents() {
    const getPos = (ev) => {
      const r = autoCanvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(r.width, ev.clientX - r.left)),
        y: Math.max(0, Math.min(r.height, ev.clientY - r.top)),
        w: Math.max(1, r.width),
        h: Math.max(1, r.height),
      };
    };

    autoCanvas.addEventListener("pointerdown", (ev) => {
      if (!currentSong) return;
      const { x, y, w, h } = getPos(ev);
      const dur = Math.max(1, currentSong.meta.durationSec);
      const t = (x / w) * dur;
      const arr = getActiveAutoArray();
      const spec = AUTO_MODES.find((m) => m.id === autoMode) || AUTO_MODES[0];

      if (autoMode === "fxPerformance") {
        const spb = 60 / (currentSong.meta.bpm || 120);
        arr.push({ time: +t.toFixed(3), dur: +spb.toFixed(3), type: fxBrushType });
        arr.sort((a, b) => a.time - b.time);
        studio.hotReloadEvents();
        onAutomationChange?.(`Add ${fxBrushType}`);
        drawAutoCanvas();
        drawCanvas();
        return;
      }

      // Hit-test existing breakpoint
      let hitIdx = -1;
      for (let i = 0; i < arr.length; i++) {
        const px = (arr[i].time / dur) * w;
        const py = (1 - (arr[i].value - spec.min) / (spec.max - spec.min)) * h;
        if (Math.hypot(x - px, y - py) < 12) { hitIdx = i; break; }
      }
      if (hitIdx >= 0) {
        draggingPtIdx = hitIdx;
        autoCanvas.setPointerCapture(ev.pointerId);
      } else {
        const val = spec.min + (1 - y / h) * (spec.max - spec.min);
        arr.push({ time: +t.toFixed(3), value: +val.toFixed(3) });
        arr.sort((a, b) => a.time - b.time);
        draggingPtIdx = arr.findIndex((p) => Math.abs(p.time - t) < 0.01);
        autoCanvas.setPointerCapture(ev.pointerId);
        drawAutoCanvas();
      }
    });

    autoCanvas.addEventListener("pointermove", (ev) => {
      if (draggingPtIdx < 0 || !currentSong || autoMode === "fxPerformance") return;
      const { x, y, w, h } = getPos(ev);
      const dur = Math.max(1, currentSong.meta.durationSec);
      const spec = AUTO_MODES.find((m) => m.id === autoMode) || AUTO_MODES[0];
      const arr = getActiveAutoArray();
      if (!arr[draggingPtIdx]) return;
      arr[draggingPtIdx].time = +((x / w) * dur).toFixed(3);
      arr[draggingPtIdx].value = +(spec.min + (1 - y / h) * (spec.max - spec.min)).toFixed(3);
      drawAutoCanvas();
    });

    const endDrag = () => {
      if (draggingPtIdx >= 0) {
        draggingPtIdx = -1;
        const arr = getActiveAutoArray();
        arr.sort((a, b) => a.time - b.time);
        studio.hotReloadEvents();
        onAutomationChange?.("Automation Edit");
        drawAutoCanvas();
      }
    };
    autoCanvas.addEventListener("pointerup", endDrag);
    autoCanvas.addEventListener("pointercancel", endDrag);

    autoCanvas.addEventListener("dblclick", (ev) => {
      if (!currentSong) return;
      const { x, w } = getPos(ev);
      const dur = Math.max(1, currentSong.meta.durationSec);
      const t = (x / w) * dur;
      const arr = getActiveAutoArray();
      const idx = arr.findIndex((p) => Math.abs(p.time - t) < Math.max(0.6, dur * 0.02));
      if (idx >= 0) {
        arr.splice(idx, 1);
        studio.hotReloadEvents();
        onAutomationChange?.("Delete Automation Point");
        drawAutoCanvas();
        drawCanvas();
      }
    });
  }

  function drawAutoCanvas() {
    if (!autoCanvas || !currentSong || !scrollEl) return;
    const baseW = Math.max(600, scrollEl.clientWidth || 900);
    const w = Math.round(baseW * zoom);
    const h = 58;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    autoCanvas.width = Math.round(w * dpr);
    autoCanvas.height = Math.round(h * dpr);
    autoCanvas.style.width = `${w}px`;
    autoCanvas.style.height = `${h}px`;

    const g = autoCanvas.getContext("2d");
    g.scale(dpr, dpr);
    g.fillStyle = "#080b13";
    g.fillRect(0, 0, w, h);

    const dur = Math.max(1, currentSong.meta.durationSec);
    const spec = AUTO_MODES.find((m) => m.id === autoMode) || AUTO_MODES[0];
    const arr = getActiveAutoArray();

    // Guide line
    g.strokeStyle = "rgba(148,163,184,0.14)";
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();

    if (autoMode === "fxPerformance") {
      for (const fx of arr) {
        const x = (fx.time / dur) * w;
        const fw = Math.max(12, ((fx.dur || 0.5) / dur) * w);
        g.fillStyle = fx.type === "tapeStop" ? "#f43f5e" : fx.type === "beatRepeat" ? "#38bdf8" : "#eab308";
        g.globalAlpha = 0.72;
        g.beginPath(); g.roundRect(x, 8, fw, h - 16, 4); g.fill();
        g.globalAlpha = 1;
        g.fillStyle = "#08090d";
        g.font = "700 9px system-ui, sans-serif";
        g.fillText(fx.type === "tapeStop" ? "TAPE" : fx.type === "beatRepeat" ? "REP" : "GLCH", x + 3, h / 2 + 3);
      }
      return;
    }

    const valToY = (v) => (1 - Math.max(0, Math.min(1, (v - spec.min) / (spec.max - spec.min)))) * (h - 10) + 5;
    const defY = valToY(spec.def);
    g.strokeStyle = spec.color;
    g.lineWidth = 2;
    g.beginPath();
    if (!arr.length) {
      g.moveTo(0, defY); g.lineTo(w, defY);
    } else {
      const sorted = arr.slice().sort((a, b) => a.time - b.time);
      g.moveTo(0, valToY(sorted[0].value));
      for (const p of sorted) g.lineTo((p.time / dur) * w, valToY(p.value));
      g.lineTo(w, valToY(sorted[sorted.length - 1].value));
    }
    g.stroke();

    for (const p of arr) {
      const px = (p.time / dur) * w;
      const py = valToY(p.value);
      g.fillStyle = "#ffffff";
      g.beginPath(); g.arc(px, py, 4.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = spec.color; g.lineWidth = 1.5; g.stroke();
    }
  }

  function buildRulerAndChords() {
    if (!currentSong || !rulerEl || !chordStripEl) return;
    const m = currentSong.meta;
    const totalBars = m.totalBars || 48;

    rulerEl.innerHTML = "";
    for (const sec of m.sections) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tl-sec-block";
      b.dataset.secId = sec.id;
      b.style.width = `${(sec.bars / totalBars) * 100}%`;
      b.style.setProperty("--sec-color", sec.color || "#3b82f6");
      b.title = `${sec.label} (Bar ${sec.startBar + 1}–${sec.startBar + sec.bars}) · คลิกข้าม / ดับเบิลคลิกลูปท่อน`;

      const tag = document.createElement("span");
      tag.className = "tl-sec-tag";
      tag.textContent = sec.shortLabel || sec.label;
      const barNum = document.createElement("span");
      barNum.className = "tl-sec-bar";
      barNum.textContent = `${sec.startBar + 1}`;
      b.append(barNum, tag);

      b.addEventListener("click", () => onSeek(sec.startSec, { play: true }));
      b.addEventListener("dblclick", () => onSectionLoop(sec));
      rulerEl.appendChild(b);
    }

    chordStripEl.innerHTML = "";
    const step = zoom < 1.5 ? 2 : 1;
    for (let i = 0; i < m.chords.length; i += step) {
      const ch = m.chords[i];
      const cell = document.createElement("div");
      cell.className = "tl-chord-cell";
      cell.style.width = `${(step / totalBars) * 100}%`;
      cell.textContent = ch.symbol;
      cell.title = `Bar ${ch.bar + 1}: ${ch.symbol}`;
      chordStripEl.appendChild(cell);
    }
  }

  function drawCanvas() {
    if (!currentSong || !canvas || !scrollEl || !stageEl) return;
    const baseW = Math.max(600, scrollEl.clientWidth || 900);
    const w = Math.round(baseW * zoom);
    const h = STEMS_META.length * LANE_H;
    stageEl.style.width = `${w}px`;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;

    const g = canvas.getContext("2d");
    g.scale(dpr, dpr);
    g.fillStyle = "#0b0d14";
    g.fillRect(0, 0, w, h);

    const m = currentSong.meta;
    const dur = Math.max(1, m.durationSec);
    const totalBars = m.totalBars || 48;
    const selStem = getSelectedStem();

    STEMS_META.forEach((sm, idx) => {
      const y = idx * LANE_H;
      if (sm.id === selStem) {
        g.fillStyle = "rgba(249, 115, 22, 0.08)";
        g.fillRect(0, y, w, LANE_H);
      } else if (idx % 2 === 1) {
        g.fillStyle = "rgba(255, 255, 255, 0.015)";
        g.fillRect(0, y, w, LANE_H);
      }
      g.strokeStyle = "rgba(255, 255, 255, 0.06)";
      g.beginPath(); g.moveTo(0, y + LANE_H - 0.5); g.lineTo(w, y + LANE_H - 0.5); g.stroke();
    });

    for (let bar = 0; bar <= totalBars; bar++) {
      const x = ((bar * m.secPerBar) / dur) * w;
      g.strokeStyle = bar % 4 === 0 ? "rgba(148, 163, 184, 0.16)" : "rgba(148, 163, 184, 0.06)";
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }

    const drawWaveform = (peaks, yTop, color, alpha = 0.78) => {
      if (!peaks || !peaks.length) return;
      const mid = yTop + LANE_H / 2;
      const maxAmp = LANE_H * 0.36;
      g.fillStyle = color;
      g.globalAlpha = alpha;
      const bw = Math.max(1.2, w / peaks.length);
      for (let i = 0; i < peaks.length; i++) {
        if (peaks[i] <= 0.002) continue;
        const amp = Math.max(1, peaks[i] * maxAmp);
        const x = (i / peaks.length) * w;
        g.fillRect(x, mid - amp, bw - 0.25, amp * 2);
      }
      g.globalAlpha = 1;
    };

    const drawClipBoxes = (yTop, color, regions) => {
      for (const [startSec, endSec, label] of regions) {
        const x = (startSec / dur) * w;
        const cw = Math.max(3, ((endSec - startSec) / dur) * w - 2);
        g.fillStyle = color;
        g.globalAlpha = 0.14;
        g.beginPath(); g.roundRect(x + 1, yTop + 3, cw, LANE_H - 6, 4); g.fill();
        g.globalAlpha = 0.4;
        g.strokeStyle = color; g.lineWidth = 1; g.stroke();
        g.globalAlpha = 1;
        if (label && cw > 44) {
          g.fillStyle = "rgba(255,255,255,0.72)";
          g.font = "600 8.5px system-ui, sans-serif";
          g.fillText(label, x + 5, yTop + 11);
        }
      }
    };

    const secRegions = m.sections.map((s) => [s.startSec, s.endSec, s.shortLabel]);

    STEMS_META.forEach((sm, idx) => {
      const yTop = idx * LANE_H;
      if (sm.id !== "vocal" && sm.id !== "sample") drawClipBoxes(yTop, sm.color, secRegions);

      if (sm.id === "keys") {
        drawWaveform(studio.stemPeaks.keys, yTop, sm.color, 0.80);
      } else if (sm.id === "guitar") {
        drawWaveform(studio.stemPeaks.guitar, yTop, sm.color, 0.80);
      } else if (sm.id === "pads") {
        drawWaveform(studio.stemPeaks.strings, yTop, sm.color, 0.72);
      } else if (sm.id === "vocal") {
        if (studio.vocalTakes?.length) {
          const vRegs = studio.vocalTakes.filter((t) => t.active).map((t) => [t.startSec, t.startSec + t.durationSec, t.name]);
          drawClipBoxes(yTop, sm.color, vRegs);
          drawWaveform(studio.stemPeaks.vocal, yTop, sm.color, 0.86);
        } else {
          g.fillStyle = "rgba(148,163,184,0.35)";
          g.font = "600 9px system-ui, sans-serif";
          g.fillText("🎤 กดแท็บ Vocal & Sample เพื่ออัดไมค์ / Demo Take", 10, yTop + LANE_H / 2 + 3);
        }
      } else if (sm.id === "sample") {
        if (studio.userSample) {
          drawClipBoxes(yTop, sm.color, [[studio.userSample.startSec || 0, dur, studio.userSample.name]]);
          drawWaveform(studio.stemPeaks.sample, yTop, sm.color, 0.85);
        } else {
          g.fillStyle = "rgba(148,163,184,0.35)";
          g.font = "600 9px system-ui, sans-serif";
          g.fillText("📼 ลากไฟล์ .WAV / .MP3 วางที่นี่เพื่อซิงก์ BPM & Key อัตโนมัติ", 10, yTop + LANE_H / 2 + 3);
        }
      } else if (sm.id === "drums") {
        if (studio.settings.acousticDrumBlend > 0.05) {
          drawWaveform(studio.stemPeaks.drumsAcoustic, yTop, "#7dd3fc", 0.35);
        }
        for (const ev of currentSong.drums) {
          const x = (ev.time / dur) * w;
          const isKick = ev.type === "kick";
          const isBack = ev.type === "snare" || ev.type === "clap" || ev.type === "rim";
          g.fillStyle = isKick ? "#38bdf8" : isBack ? "#f8fafc" : "rgba(56, 189, 248, 0.55)";
          const bh = (isKick ? 13 : isBack ? 9 : 5) * (0.5 + ev.vel * 0.5);
          const by = isKick ? yTop + LANE_H - 5 - bh : isBack ? yTop + 15 : yTop + 6;
          g.fillRect(x, by, isKick ? 2 : 1.3, bh);
        }
      } else if (sm.id === "bass") {
        g.fillStyle = sm.color;
        for (const n of currentSong.bass) {
          const x = (n.time / dur) * w;
          const nw = Math.max(2, (n.dur / dur) * w - 1);
          const pitchNorm = Math.max(0, Math.min(1, (n.midi - 28) / 26));
          const ny = yTop + LANE_H - 9 - pitchNorm * (LANE_H - 18);
          g.fillRect(x, ny, nw, 3.6);
        }
      } else if (sm.id === "lead") {
        g.fillStyle = sm.color;
        for (const n of currentSong.lead) {
          const x = (n.time / dur) * w;
          const nw = Math.max(2.2, (n.dur / dur) * w - 0.5);
          const pitchNorm = Math.max(0, Math.min(1, (n.midi - 58) / 28));
          const ny = yTop + LANE_H - 8 - pitchNorm * (LANE_H - 16);
          g.fillRect(x, ny, nw, 3.4);
        }
      } else if (sm.id === "arp") {
        g.fillStyle = sm.color;
        for (const n of currentSong.arp) {
          const x = (n.time / dur) * w;
          const pitchNorm = Math.max(0, Math.min(1, (n.midi - 68) / 20));
          const ny = yTop + LANE_H - 7 - pitchNorm * (LANE_H - 14);
          g.fillRect(x, ny, 2.2, 2.2);
        }
      } else if (sm.id === "fx") {
        for (const f of currentSong.fx) {
          const x = (f.time / dur) * w;
          const fw = Math.max(4, (f.dur / dur) * w);
          g.fillStyle = f.type === "subDrop" ? "#ef4444" : "#fb923c";
          g.globalAlpha = 0.58;
          g.beginPath();
          if (f.type === "riser" || f.type === "reverseCrash") {
            g.moveTo(x, yTop + LANE_H - 5); g.lineTo(x + fw, yTop + 8); g.lineTo(x + fw, yTop + LANE_H - 5);
          } else {
            g.moveTo(x, yTop + 8); g.lineTo(x + fw, yTop + LANE_H - 5); g.lineTo(x, yTop + LANE_H - 5);
          }
          g.closePath(); g.fill();
          g.globalAlpha = 1;
        }
        // Performance FX markers (Tape Stop / Beat Repeat / Glitch)
        for (const pf of currentSong.automation?.fxPerformance || []) {
          const x = (pf.time / dur) * w;
          const fw = Math.max(6, ((pf.dur || 0.5) / dur) * w);
          g.fillStyle = pf.type === "tapeStop" ? "#f43f5e" : pf.type === "beatRepeat" ? "#38bdf8" : "#eab308";
          g.fillRect(x, yTop + 5, fw, LANE_H - 10);
        }
      }
    });
  }

  function syncSelected() {
    const sel = getSelectedStem();
    for (const [id, obj] of headerRows.entries()) {
      obj.row.classList.toggle("selected", id === sel);
    }
  }

  function syncControls() {
    const anySolo = Object.values(studio.settings.stemOverrides).some((s) => s?.solo);
    for (const [id, obj] of headerRows.entries()) {
      const ov = studio.settings.stemOverrides[id] || {};
      const muted = Boolean(ov.muted || (anySolo && !ov.solo));
      obj.mBtn.classList.toggle("on", Boolean(ov.muted));
      obj.sBtn.classList.toggle("on", Boolean(ov.solo));
      obj.row.classList.toggle("muted", muted);
      obj.vol.value = String(Math.round((ov.gain ?? 1) * 100));
    }
  }

  function updateFrame(curTime, levels) {
    if (!currentSong || !playheadEl || !loopShadeEl) return;
    const dur = Math.max(1, currentSong.meta.durationSec);
    const pct = Math.max(0, Math.min(100, (curTime / dur) * 100));
    playheadEl.style.left = `${pct}%`;

    if (studio.loopRegion) {
      loopShadeEl.classList.remove("hidden");
      loopShadeEl.style.left = `${(studio.loopRegion.startSec / dur) * 100}%`;
      loopShadeEl.style.width = `${((studio.loopRegion.endSec - studio.loopRegion.startSec) / dur) * 100}%`;
    } else {
      loopShadeEl.classList.add("hidden");
    }

    let curSecId = currentSong.meta.sections[0]?.id;
    for (const s of currentSong.meta.sections) if (curTime >= s.startSec) curSecId = s.id;
    if (curSecId !== lastCurSecId) {
      lastCurSecId = curSecId;
      for (const b of rulerEl.querySelectorAll(".tl-sec-block")) {
        b.classList.toggle("active", b.dataset.secId === curSecId);
        b.classList.toggle("looping", Boolean(studio.loopRegion && studio.loopRegion.sectionId === b.dataset.secId));
      }
    }

    for (const [id, obj] of headerRows.entries()) {
      const lv = levels?.[id] || 0;
      obj.meterFill.style.width = `${Math.round(lv * 100)}%`;
    }
  }

  renderStructure();
  window.addEventListener("resize", () => {
    drawCanvas();
    if (autoOpen) drawAutoCanvas();
  });

  return {
    setSong(song) {
      currentSong = song;
      lastCurSecId = null;
      buildRulerAndChords();
      syncControls();
      syncSelected();
      drawCanvas();
      if (arrangerOpen) renderArrangerBar();
      if (autoOpen) drawAutoCanvas();
    },
    toggleArranger(open = null) {
      arrangerOpen = open !== null ? open : !arrangerOpen;
      arrangerBarEl.classList.toggle("hidden", !arrangerOpen);
      if (arrangerOpen) renderArrangerBar();
    },
    toggleAutomation(open = null) {
      autoOpen = open !== null ? open : !autoOpen;
      autoBarEl.classList.toggle("hidden", !autoOpen);
      autoStageWrap.classList.toggle("hidden", !autoOpen);
      if (autoOpen) { renderAutoToolbar(); drawAutoCanvas(); }
    },
    redraw() {
      drawCanvas();
      if (autoOpen) drawAutoCanvas();
    },
    syncControls,
    syncSelected,
    updateFrame,
  };
}
