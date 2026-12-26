// Pro Studio Dock Panels:
// 1. Visual 5-Band Parametric EQ (with Live Spectrum Overlay + Draggable Nodes) + Reorderable Modular FX Rack (w/ GR Meter + Guitar Amp/Cab IR + Bypass A/B)
// 2. Vocal & Mic Recording Studio (Count-In, Monitor, Take Lanes/Comping, Key-Locked Auto-Tune, De-Esser, Doubler/Harmony, Hum-to-Melody + Chord Suggestion) & User Audio/Sample Importer (BPM/Key Alignment)

import {
  GUITAR_CAB_PRESETS,
  createDefaultEqBands,
  evalBiquadMagnitudeDb,
} from "../audio/fx-rack.js";
import { STEMS_META } from "../audio/spatial-studio.js";

const EQ_MIN_F = 20;
const EQ_MAX_F = 20000;
const EQ_MIN_DB = -15;
const EQ_MAX_DB = 15;

function freqToX(f, w) {
  const logMin = Math.log10(EQ_MIN_F);
  const logMax = Math.log10(EQ_MAX_F);
  return ((Math.log10(Math.max(EQ_MIN_F, Math.min(EQ_MAX_F, f))) - logMin) / (logMax - logMin)) * w;
}

function xToFreq(x, w) {
  const logMin = Math.log10(EQ_MIN_F);
  const logMax = Math.log10(EQ_MAX_F);
  const frac = Math.max(0, Math.min(1, x / Math.max(1, w)));
  return Math.round(Math.pow(10, logMin + frac * (logMax - logMin)));
}

function dbToY(db, h) {
  return ((EQ_MAX_DB - Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, db))) / (EQ_MAX_DB - EQ_MIN_DB)) * h;
}

function yToDb(y, h) {
  const frac = Math.max(0, Math.min(1, y / Math.max(1, h)));
  return +(EQ_MAX_DB - frac * (EQ_MAX_DB - EQ_MIN_DB)).toFixed(1);
}

/* ================= 1. VISUAL PARAMETRIC EQ & MODULAR FX RACK ================= */
export function createFxEqView({ rootEl, studio, getSelectedStem, onStemMutated }) {
  const specBytes = new Uint8Array(256);
  let eqCanvas = null;
  let draggingBandIdx = -1;
  let grFillEl = null;
  let grValEl = null;
  let selectedBandIdx = 2;

  function render() {
    const stemId = getSelectedStem();
    const sm = STEMS_META.find((s) => s.id === stemId) || STEMS_META[0];
    const ov = studio.settings.stemOverrides[stemId] || {};
    const bands = studio.getStemEqBands(stemId).map((b) => ({ ...b }));
    const rack = studio.getStemFxRack(stemId).map((m) => ({ ...m }));
    const bypassed = Boolean(ov.fxRackBypass);

    rootEl.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "fxeq-layout";

    // Left Column: Visual 5-Band Parametric EQ
    const eqCol = document.createElement("div");
    eqCol.className = "fxeq-eq-col";

    const eqHead = document.createElement("div");
    eqHead.className = "fxeq-head";
    eqHead.innerHTML = `<div class="fxeq-title"><span style="color:${sm.color}">${sm.icon} ${sm.label}</span> · Parametric EQ</div>`;

    const eqActs = document.createElement("div");
    eqActs.className = "fxeq-acts";
    const hpfBtn = document.createElement("button");
    hpfBtn.type = "button";
    hpfBtn.className = `btn ghost tiny${bands[0].enabled ? " active-pill" : ""}`;
    hpfBtn.textContent = bands[0].enabled ? `Low-Cut ${bands[0].freq}Hz` : "Low-Cut Off";
    hpfBtn.addEventListener("click", () => {
      const next = studio.getStemEqBands(stemId).map((b, i) => (i === 0 ? { ...b, enabled: !b.enabled, freq: b.enabled ? b.freq : Math.max(80, b.freq) } : { ...b }));
      studio.updateStemOverride(stemId, { eqBands: next });
      onStemMutated?.("Toggle Low-Cut");
      render();
    });

    const resetEqBtn = document.createElement("button");
    resetEqBtn.type = "button";
    resetEqBtn.className = "btn ghost tiny";
    resetEqBtn.textContent = "Reset EQ";
    resetEqBtn.addEventListener("click", () => {
      studio.updateStemOverride(stemId, { eqBands: createDefaultEqBands(), eqLow: 0, eqMid: 0, eqHigh: 0 });
      onStemMutated?.("Reset EQ");
      render();
    });
    eqActs.append(hpfBtn, resetEqBtn);
    eqHead.appendChild(eqActs);

    eqCanvas = document.createElement("canvas");
    eqCanvas.className = "fxeq-canvas";
    eqCanvas.width = 460;
    eqCanvas.height = 148;

    const getCanvasPos = (ev) => {
      const r = eqCanvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - r.left) / Math.max(1, r.width)) * eqCanvas.width,
        y: ((ev.clientY - r.top) / Math.max(1, r.height)) * eqCanvas.height,
      };
    };

    eqCanvas.addEventListener("pointerdown", (ev) => {
      const { x, y } = getCanvasPos(ev);
      const curBands = studio.getStemEqBands(stemId);
      let best = -1;
      let bestD = 22;
      curBands.forEach((b, idx) => {
        const bx = freqToX(b.freq, eqCanvas.width);
        const by = dbToY(b.type === "highpass" ? 0 : b.gain, eqCanvas.height);
        const d = Math.hypot(x - bx, y - by);
        if (d < bestD) { bestD = d; best = idx; }
      });
      if (best >= 0) {
        draggingBandIdx = best;
        selectedBandIdx = best;
        eqCanvas.setPointerCapture(ev.pointerId);
      }
    });

    eqCanvas.addEventListener("pointermove", (ev) => {
      if (draggingBandIdx < 0) return;
      const { x, y } = getCanvasPos(ev);
      const curBands = studio.getStemEqBands(stemId).map((b) => ({ ...b }));
      const b = curBands[draggingBandIdx];
      b.freq = b.type === "highpass" ? Math.max(20, Math.min(500, xToFreq(x, eqCanvas.width))) : Math.max(30, Math.min(18000, xToFreq(x, eqCanvas.width)));
      if (b.type === "highpass") b.enabled = true;
      else b.gain = yToDb(y, eqCanvas.height);
      studio.updateStemOverride(stemId, { eqBands: curBands });
    });

    const endDrag = () => {
      if (draggingBandIdx >= 0) {
        draggingBandIdx = -1;
        onStemMutated?.("EQ Edit");
        render();
      }
    };
    eqCanvas.addEventListener("pointerup", endDrag);
    eqCanvas.addEventListener("pointercancel", endDrag);

    // Band micro-sliders bar
    const bandBar = document.createElement("div");
    bandBar.className = "fxeq-band-bar";
    const selB = bands[selectedBandIdx] || bands[2];
    bands.forEach((b, idx) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `chip${idx === selectedBandIdx ? " active" : ""}`;
      chip.textContent = b.type === "highpass"
        ? `HPF ${b.enabled ? b.freq + "Hz" : "Off"}`
        : `${b.label} ${b.gain > 0 ? "+" : ""}${b.gain}dB`;
      chip.addEventListener("click", () => {
        selectedBandIdx = idx;
        render();
      });
      bandBar.appendChild(chip);
    });

    const qRow = document.createElement("div");
    qRow.className = "fxeq-q-row";
    qRow.innerHTML = `<span class="tiny-lbl">${selB.label} · ${selB.freq} Hz · Q ${selB.q.toFixed(2)}</span>`;
    const qInp = document.createElement("input");
    qInp.type = "range"; qInp.min = "0.3"; qInp.max = "8"; qInp.step = "0.1"; qInp.value = String(selB.q);
    qInp.addEventListener("input", () => {
      const next = studio.getStemEqBands(stemId).map((b, i) => (i === selectedBandIdx ? { ...b, q: Number(qInp.value) } : { ...b }));
      studio.updateStemOverride(stemId, { eqBands: next });
      qRow.querySelector(".tiny-lbl").textContent = `${selB.label} · ${selB.freq} Hz · Q ${Number(qInp.value).toFixed(2)}`;
    });
    qRow.appendChild(qInp);

    eqCol.append(eqHead, eqCanvas, bandBar, qRow);

    // Guitar Amp / Cab IR selector (always handy when Guitar is selected!)
    if (stemId === "guitar") {
      const cabBox = document.createElement("div");
      cabBox.className = "cab-box";
      const lbl = document.createElement("span");
      lbl.className = "tiny-lbl";
      lbl.textContent = "🎸 Electric Guitar Amp / Cabinet IR:";
      const sel = document.createElement("select");
      sel.className = "ed-select";
      for (const p of GUITAR_CAB_PRESETS) {
        const o = document.createElement("option");
        o.value = p.id;
        o.textContent = p.label;
        if (studio.settings.guitarCab === p.id) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener("change", () => {
        studio.updateSetting("guitarCab", sel.value);
        onStemMutated?.("Guitar Cab IR");
      });
      cabBox.append(lbl, sel);
      eqCol.appendChild(cabBox);
    }

    // Right Column: Reorderable Modular FX Rack + Bypass A/B + GR Meter
    const rackCol = document.createElement("div");
    rackCol.className = "fxeq-rack-col";

    const rackHead = document.createElement("div");
    rackHead.className = "fxeq-head";
    rackHead.innerHTML = `<div class="fxeq-title">Modular FX Rack <span class="tiny-lbl">(ลำดับสัญญาณบน→ล่าง)</span></div>`;

    const bypassBtn = document.createElement("button");
    bypassBtn.type = "button";
    bypassBtn.className = `btn ghost tiny${bypassed ? " active-warn" : ""}`;
    bypassBtn.textContent = bypassed ? "Bypass A/B: OFF (Dry)" : "Bypass A/B: ON (Wet)";
    bypassBtn.addEventListener("click", () => {
      studio.updateStemOverride(stemId, { fxRackBypass: !bypassed }, { requiresRebuild: true });
      onStemMutated?.("FX Rack Bypass");
      render();
    });
    rackHead.appendChild(bypassBtn);

    const modList = document.createElement("div");
    modList.className = "fx-mod-list";

    const commitRack = (nextRack, label = "FX Rack") => {
      studio.updateStemOverride(stemId, { fxRack: nextRack }, { requiresRebuild: true });
      onStemMutated?.(label);
      render();
    };

    rack.forEach((mod, idx) => {
      const card = document.createElement("div");
      card.className = `fx-mod-card${mod.enabled && !bypassed ? " active" : ""}`;

      const top = document.createElement("div");
      top.className = "fx-mod-top";

      const tog = document.createElement("button");
      tog.type = "button";
      tog.className = `fx-led${mod.enabled ? " on" : ""}`;
      tog.textContent = mod.enabled ? "ON" : "OFF";
      tog.addEventListener("click", () => {
        const next = rack.map((m, i) => (i === idx ? { ...m, enabled: !m.enabled } : m));
        commitRack(next, `Toggle ${mod.label}`);
      });

      const name = document.createElement("strong");
      name.className = "fx-mod-name";
      name.textContent = mod.label;

      const orderBtns = document.createElement("div");
      orderBtns.className = "fx-order-btns";
      const up = document.createElement("button");
      up.type = "button"; up.className = "tiny-ico"; up.textContent = "↑"; up.disabled = idx === 0;
      up.title = "เลื่อนขึ้น";
      up.addEventListener("click", () => {
        const next = rack.slice();
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        commitRack(next, "Reorder FX");
      });
      const dn = document.createElement("button");
      dn.type = "button"; dn.className = "tiny-ico"; dn.textContent = "↓"; dn.disabled = idx === rack.length - 1;
      dn.title = "เลื่อนลง";
      dn.addEventListener("click", () => {
        const next = rack.slice();
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        commitRack(next, "Reorder FX");
      });
      orderBtns.append(up, dn);
      top.append(tog, name, orderBtns);

      const ctrls = document.createElement("div");
      ctrls.className = "fx-mod-ctrls";

      const mkMini = (lbl, min, max, step, val, fmt, key) => {
        const w = document.createElement("label");
        w.className = "fx-mini";
        w.innerHTML = `<span>${lbl} <em>${fmt(val)}</em></span>`;
        const inp = document.createElement("input");
        inp.type = "range"; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(val);
        inp.addEventListener("change", () => {
          const next = rack.map((m, i) => (i === idx ? { ...m, [key]: Number(inp.value) } : m));
          commitRack(next, `FX ${mod.label}`);
        });
        inp.addEventListener("input", () => {
          w.querySelector("em").textContent = fmt(Number(inp.value));
        });
        w.appendChild(inp);
        return w;
      };

      if (mod.id === "compressor") {
        ctrls.append(
          mkMini("Thresh", -40, -4, 1, mod.threshold, (v) => `${v}dB`, "threshold"),
          mkMini("Ratio", 1.5, 12, 0.5, mod.ratio, (v) => `${v}:1`, "ratio"),
        );
        const grWrap = document.createElement("div");
        grWrap.className = "fx-gr-wrap";
        grWrap.innerHTML = `<span class="tiny-lbl">GR</span><div class="fx-gr-track"><div class="fx-gr-fill"></div></div><em class="fx-gr-val">0.0 dB</em>`;
        grFillEl = grWrap.querySelector(".fx-gr-fill");
        grValEl = grWrap.querySelector(".fx-gr-val");
        ctrls.appendChild(grWrap);
      } else if (mod.id === "saturation") {
        const sel = document.createElement("select");
        sel.className = "ed-select tiny";
        for (const [v, t] of [["tape", "Tape"], ["tube", "Tube"]]) {
          const o = document.createElement("option"); o.value = v; o.textContent = t;
          if (mod.mode === v) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener("change", () => commitRack(rack.map((m, i) => (i === idx ? { ...m, mode: sel.value } : m)), "Sat Mode"));
        ctrls.append(sel, mkMini("Drive", 1, 6, 0.2, mod.drive, (v) => `${v.toFixed(1)}×`, "drive"), mkMini("Mix", 0, 1, 0.05, mod.mix, (v) => `${Math.round(v * 100)}%`, "mix"));
      } else if (mod.id === "modulation") {
        const sel = document.createElement("select");
        sel.className = "ed-select tiny";
        for (const [v, t] of [["chorus", "Chorus"], ["flanger", "Flanger"], ["phaser", "Phaser"]]) {
          const o = document.createElement("option"); o.value = v; o.textContent = t;
          if (mod.mode === v) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener("change", () => commitRack(rack.map((m, i) => (i === idx ? { ...m, mode: sel.value } : m)), "Mod Mode"));
        ctrls.append(sel, mkMini("Rate", 0.2, 6, 0.1, mod.rate, (v) => `${v.toFixed(1)}Hz`, "rate"), mkMini("Mix", 0, 1, 0.05, mod.mix, (v) => `${Math.round(v * 100)}%`, "mix"));
      } else if (mod.id === "delay") {
        const sel = document.createElement("select");
        sel.className = "ed-select tiny";
        for (const s of ["1/4", "1/8", "1/8D", "1/16", "1/4T"]) {
          const o = document.createElement("option"); o.value = s; o.textContent = s;
          if (mod.sync === s) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener("change", () => commitRack(rack.map((m, i) => (i === idx ? { ...m, sync: sel.value } : m)), "Delay Sync"));
        ctrls.append(sel, mkMini("Fdbk", 0.05, 0.75, 0.05, mod.feedback, (v) => `${Math.round(v * 100)}%`, "feedback"), mkMini("Mix", 0, 0.75, 0.05, mod.mix, (v) => `${Math.round(v * 100)}%`, "mix"));
      } else if (mod.id === "bitcrusher") {
        ctrls.append(
          mkMini("Bits", 4, 14, 1, mod.bits, (v) => `${v}-bit`, "bits"),
          mkMini("LPF", 800, 12000, 200, mod.lowpass, (v) => `${(v / 1000).toFixed(1)}k`, "lowpass"),
          mkMini("Mix", 0, 1, 0.05, mod.crushMix, (v) => `${Math.round(v * 100)}%`, "crushMix"),
        );
      }

      card.append(top, ctrls);
      modList.appendChild(card);
    });

    rackCol.append(rackHead, modList);
    wrap.append(eqCol, rackCol);
    rootEl.appendChild(wrap);
    drawEqCanvas();
  }

  function drawEqCanvas() {
    if (!eqCanvas) return;
    const stemId = getSelectedStem();
    const sm = STEMS_META.find((s) => s.id === stemId) || STEMS_META[0];
    const bands = studio.getStemEqBands(stemId);
    const w = eqCanvas.width;
    const h = eqCanvas.height;
    const g = eqCanvas.getContext("2d");

    g.fillStyle = "#080b12";
    g.fillRect(0, 0, w, h);

    // Log frequency grid lines
    g.strokeStyle = "rgba(148,163,184,0.12)";
    g.lineWidth = 1;
    for (const f of [50, 100, 250, 500, 1000, 2500, 5000, 10000]) {
      const x = freqToX(f, w);
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      g.fillStyle = "rgba(148,163,184,0.45)";
      g.font = "600 8px monospace";
      g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 2, h - 3);
    }
    // 0 dB center line
    const y0 = dbToY(0, h);
    g.strokeStyle = "rgba(148,163,184,0.28)";
    g.beginPath(); g.moveTo(0, y0); g.lineTo(w, y0); g.stroke();

    // Live Spectrum Overlay behind EQ curve
    studio.getSpectrumBytes(specBytes);
    const sr = 48000;
    const binHz = sr / 2048;
    g.beginPath();
    g.moveTo(0, h);
    for (let i = 1; i < specBytes.length; i++) {
      const freq = i * binHz;
      if (freq < EQ_MIN_F || freq > EQ_MAX_F) continue;
      const x = freqToX(freq, w);
      const y = h - (specBytes[i] / 255) * (h * 0.85);
      g.lineTo(x, y);
    }
    g.lineTo(w, h);
    g.closePath();
    g.fillStyle = studio.playing ? "rgba(56, 189, 248, 0.16)" : "rgba(100, 116, 139, 0.08)";
    g.fill();

    // Exact RBJ Composite EQ Magnitude Curve
    g.beginPath();
    for (let px = 0; px <= w; px += 2) {
      const f = xToFreq(px, w);
      const db = evalBiquadMagnitudeDb(bands, f, sr);
      const y = dbToY(db, h);
      if (px === 0) g.moveTo(px, y);
      else g.lineTo(px, y);
    }
    g.strokeStyle = sm.color || "#f97316";
    g.lineWidth = 2.2;
    g.stroke();

    // Fill under/over 0 dB line
    g.lineTo(w, y0);
    g.lineTo(0, y0);
    g.closePath();
    g.fillStyle = `${sm.color || "#f97316"}22`;
    g.fill();

    // Draggable Band Control Nodes
    bands.forEach((b, idx) => {
      const bx = freqToX(b.freq, w);
      const by = dbToY(b.type === "highpass" ? 0 : b.gain, h);
      const isSel = idx === selectedBandIdx || idx === draggingBandIdx;
      g.fillStyle = b.enabled === false ? "#475569" : isSel ? "#ffffff" : (sm.color || "#f97316");
      g.beginPath();
      g.arc(bx, by, isSel ? 6.5 : 5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#080b12";
      g.lineWidth = 1.5;
      g.stroke();
      g.fillStyle = "#e2e8f0";
      g.font = "700 8px system-ui, sans-serif";
      g.fillText(String(idx + 1), bx - 2.5, by - 8);
    });
  }

  function updateMeters() {
    drawEqCanvas();
    if (grFillEl && grValEl) {
      const gr = studio.getStemGainReductionDb(getSelectedStem()); // negative dB
      const pct = Math.min(100, (Math.abs(gr) / 18) * 100);
      grFillEl.style.width = `${pct.toFixed(1)}%`;
      grValEl.textContent = `${gr.toFixed(1)} dB`;
    }
  }

  render();
  return { render, updateMeters };
}

/* ================= 2. VOCAL MIC RECORDING, AUTO-TUNE, HUM-TO-MELODY & SAMPLE IMPORT ================= */
export function createVocalSampleView({ rootEl, studio, getSong, onSongMutated, onApplyChords }) {
  let monitorEnabled = false;
  let humResult = null;
  let recStatusText = "พร้อมอัดเสียงไมโครโฟน หรือสร้าง Demo Vocal Take";

  function render() {
    const song = getSong();
    const vfx = studio.settings.vocalFx;
    rootEl.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "vox-layout";

    // Column 1: Mic Recording + Comping Take Lanes + Hum-to-Melody
    const micCol = document.createElement("div");
    micCol.className = "vox-col";

    const micHead = document.createElement("div");
    micHead.className = "fxeq-head";
    micHead.innerHTML = `<div class="fxeq-title">🎤 Mic Recording &amp; Comping Takes</div>`;

    const recRow = document.createElement("div");
    recRow.className = "vox-btn-row";

    const recBtn = document.createElement("button");
    recBtn.type = "button";
    recBtn.className = `btn ${studio.micRecording ? "danger" : "primary"} small`;
    recBtn.textContent = studio.micRecording ? "■ หยุดอัด Mic" : "● อัดไมค์เข้าไทม์ไลน์";
    recBtn.addEventListener("click", async () => {
      if (studio.micRecording) {
        studio.stopMicRecording();
        recStatusText = "กำลังประมวลผลเสียงร้อง + Auto-Tune...";
        render();
      } else {
        try {
          recStatusText = "กำลังนับ Count-in...";
          render();
          await studio.startMicRecording({
            monitor: monitorEnabled,
            countInBars: studio.settings.countInBars,
            onCountIn: (rem) => {
              recStatusText = `Count-In: ${rem}...`;
              const stEl = rootEl.querySelector(".vox-status");
              if (stEl) stEl.textContent = recStatusText;
            },
            onComplete: (take, err) => {
              recStatusText = take
                ? `บันทึก "${take.name}" (${take.durationSec.toFixed(1)}s) + ล็อกคีย์ Auto-Tune แล้ว`
                : `อัดไมค์ไม่สำเร็จ: ${err?.message || "Unknown"}`;
              onSongMutated?.("Mic Take Recorded");
              render();
            },
          });
          recStatusText = "🔴 กำลังอัดเสียงไมโครโฟน...";
          render();
        } catch (err) {
          recStatusText = err.message;
          render();
        }
      }
    });

    const demoBtn = document.createElement("button");
    demoBtn.type = "button";
    demoBtn.className = "btn ghost small";
    demoBtn.textContent = "✨ สร้าง Demo Vocal Take";
    demoBtn.title = "สร้างเทคเสียงร้องตัวอย่าง (สำหรับทดสอบ Auto-Tune / Comping / Hum-to-Melody โดยไม่ต้องต่อไมค์)";
    demoBtn.addEventListener("click", () => {
      const take = studio.generateDemoVocalTake();
      if (take) {
        recStatusText = `สร้าง "${take.name}" แล้ว — ลองปรับ Auto-Tune / Harmony หรือกด Hum→MIDI ได้เลย`;
        onSongMutated?.("Demo Vocal Take");
        render();
      }
    });

    const monBtn = document.createElement("button");
    monBtn.type = "button";
    monBtn.className = `btn ghost tiny${monitorEnabled ? " active-pill" : ""}`;
    monBtn.textContent = monitorEnabled ? "🎧 Monitor ON" : "🎧 Monitor Off";
    monBtn.addEventListener("click", () => { monitorEnabled = !monitorEnabled; render(); });

    const ciSel = document.createElement("select");
    ciSel.className = "ed-select tiny";
    for (const [v, t] of [[0, "No Count-In"], [1, "Count-In 1 Bar"], [2, "Count-In 2 Bars"]]) {
      const o = document.createElement("option"); o.value = String(v); o.textContent = t;
      if (studio.settings.countInBars === v) o.selected = true;
      ciSel.appendChild(o);
    }
    ciSel.addEventListener("change", () => { studio.settings.countInBars = Number(ciSel.value); });

    recRow.append(recBtn, demoBtn, monBtn, ciSel);

    const stLine = document.createElement("div");
    stLine.className = "vox-status";
    stLine.textContent = recStatusText;

    // Take Lanes / Comping List
    const takesList = document.createElement("div");
    takesList.className = "vox-takes";
    if (!studio.vocalTakes.length) {
      takesList.innerHTML = `<div class="tiny-lbl">ยังไม่มี Take — กด "อัดไมค์" หรือ "สร้าง Demo Vocal Take"</div>`;
    } else {
      for (const take of studio.vocalTakes) {
        const row = document.createElement("div");
        row.className = `vox-take-row${take.active ? " active" : ""}`;
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = Boolean(take.active);
        chk.title = "เปิด/ปิด Take ในการ Comp";
        chk.addEventListener("change", () => {
          studio.setVocalTakeActive(take.id, chk.checked, false);
          onSongMutated?.("Vocal Comp Toggle");
          render();
        });
        const info = document.createElement("span");
        info.className = "vox-take-info";
        info.textContent = `${take.name} · ${take.startSec.toFixed(1)}s (${take.durationSec.toFixed(1)}s)`;

        const soloT = document.createElement("button");
        soloT.type = "button"; soloT.className = "btn ghost tiny"; soloT.textContent = "ใช้เทคนี้เดี่ยว";
        soloT.addEventListener("click", () => {
          studio.setVocalTakeActive(take.id, true, true);
          onSongMutated?.("Comp Exclusive Take");
          render();
        });

        const delT = document.createElement("button");
        delT.type = "button"; delT.className = "tiny-ico"; delT.textContent = "✕";
        delT.addEventListener("click", () => {
          studio.deleteVocalTake(take.id);
          onSongMutated?.("Delete Vocal Take");
          render();
        });
        row.append(chk, info, soloT, delT);
        takesList.appendChild(row);
      }
    }

    // Hum-to-Melody Box
    const humBox = document.createElement("div");
    humBox.className = "hum-box";
    const humBtn = document.createElement("button");
    humBtn.type = "button";
    humBtn.className = "btn ghost small";
    humBtn.textContent = "🎵 Hum-to-Melody (แปลงเสียงร้อง → MIDI + คอร์ด)";
    humBtn.disabled = studio.vocalTakes.length === 0;
    humBtn.addEventListener("click", () => {
      humResult = studio.analyzeHumToMelody();
      if (humResult) {
        recStatusText = `ตรวจพบทำนอง ${humResult.notes.length} โน้ต + แนะนำคอร์ด ${humResult.suggestedChords.map((c) => c.symbol).join(" → ")}`;
      }
      render();
    });
    humBox.appendChild(humBtn);

    if (humResult && humResult.notes.length) {
      const resRow = document.createElement("div");
      resRow.className = "hum-res";
      resRow.innerHTML = `<span class="tiny-lbl">พบ ${humResult.notes.length} โน้ต · คอร์ดแนะนำ: <strong>${humResult.suggestedChords.map((c) => c.symbol).join(" · ")}</strong></span>`;
      const injLead = document.createElement("button");
      injLead.type = "button"; injLead.className = "btn primary tiny"; injLead.textContent = "ใส่เป็น Lead MIDI";
      injLead.addEventListener("click", () => {
        if (!song) return;
        const t0 = humResult.take.startSec || 0;
        const t1 = t0 + humResult.take.durationSec;
        song.lead = song.lead.filter((n) => n.time < t0 || n.time > t1).concat(humResult.notes).sort((a, b) => a.time - b.time);
        studio.hotReloadEvents();
        onSongMutated?.("Hum-to-Melody Inject");
        recStatusText = `นำทำนอง ${humResult.notes.length} โน้ตเข้าแทร็ก Lead เรียบร้อย!`;
        render();
      });
      const appCh = document.createElement("button");
      appCh.type = "button"; appCh.className = "btn ghost tiny"; appCh.textContent = "ใช้คอร์ดที่แนะนำ";
      appCh.addEventListener("click", () => {
        onApplyChords?.(humResult.suggestedChords.map((c) => ({ deg: c.deg, q: c.q })));
      });
      resRow.append(injLead, appCh);
      humBox.appendChild(resRow);
    }

    micCol.append(micHead, recRow, stLine, takesList, humBox);

    // Column 2: Vocal FX Chain (Key-Locked Auto-Tune, De-Esser, Comp, Doubler/Harmony, Reverb Throw)
    const vfxCol = document.createElement("div");
    vfxCol.className = "vox-col";
    const vfxHead = document.createElement("div");
    vfxHead.className = "fxeq-head";
    vfxHead.innerHTML = `<div class="fxeq-title">🎛 Vocal FX Chain <span class="tiny-lbl">(Key-Lock: ${song?.meta.keyName || "Auto"})</span></div>`;

    const mkVfxSl = (lbl, min, max, step, val, fmt, key, reprocess = false) => {
      const l = document.createElement("label");
      l.className = "fx-mini";
      l.innerHTML = `<span>${lbl} <em>${fmt(val)}</em></span>`;
      const inp = document.createElement("input");
      inp.type = "range"; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(val);
      inp.addEventListener("input", () => { l.querySelector("em").textContent = fmt(Number(inp.value)); });
      inp.addEventListener("change", () => {
        studio.settings.vocalFx = { ...studio.settings.vocalFx, [key]: Number(inp.value) };
        if (reprocess) studio.reprocessVocalAutoTune();
        studio.hotReloadEvents();
      });
      l.appendChild(inp);
      return l;
    };

    const harmRow = document.createElement("div");
    harmRow.className = "vox-harm-row";
    harmRow.innerHTML = `<span class="tiny-lbl">Harmony Voice:</span>`;
    const harmSel = document.createElement("select");
    harmSel.className = "ed-select tiny";
    for (const [v, t] of [["off", "Off"], ["thirdUp", "+3rd Diatonic"], ["fifthUp", "+5th Harmony"], ["octaveDown", "−1 Octave Low"]]) {
      const o = document.createElement("option"); o.value = v; o.textContent = t;
      if (vfx.harmonyMode === v) o.selected = true;
      harmSel.appendChild(o);
    }
    harmSel.addEventListener("change", () => {
      studio.settings.vocalFx = { ...studio.settings.vocalFx, harmonyMode: harmSel.value };
      studio.reprocessVocalAutoTune();
      studio.hotReloadEvents();
    });
    harmRow.appendChild(harmSel);

    const vfxGrid = document.createElement("div");
    vfxGrid.className = "vox-fx-grid";
    vfxGrid.append(
      mkVfxSl("Auto-Tune Key-Lock", 0, 1, 0.05, vfx.autoTuneStrength, (v) => `${Math.round(v * 100)}%`, "autoTuneStrength", true),
      mkVfxSl("Retune Speed", 0.2, 0.98, 0.04, vfx.retuneSpeed, (v) => `${Math.round(v * 100)}%`, "retuneSpeed", true),
      mkVfxSl("De-Esser (7.2kHz)", 0, 1, 0.05, vfx.deEsser, (v) => `${Math.round(v * 100)}%`, "deEsser", false),
      mkVfxSl("Vocal Compressor", 0, 1, 0.05, vfx.compressor, (v) => `${Math.round(v * 100)}%`, "compressor", false),
      mkVfxSl("Stereo Doubler", 0, 1, 0.05, vfx.doublerMix, (v) => `${Math.round(v * 100)}%`, "doublerMix", false),
      mkVfxSl("Reverb Throw", 0, 1, 0.05, vfx.reverbThrow, (v) => `${Math.round(v * 100)}%`, "reverbThrow", false),
    );
    vfxCol.append(vfxHead, vfxGrid, harmRow);

    // Column 3: User Audio / Sample Import (.WAV / .MP3) with BPM & Key Alignment
    const smplCol = document.createElement("div");
    smplCol.className = "vox-col";
    const smplHead = document.createElement("div");
    smplHead.className = "fxeq-head";
    smplHead.innerHTML = `<div class="fxeq-title">📼 User Audio / Sample Import</div>`;

    const fileInp = document.createElement("input");
    fileInp.type = "file";
    fileInp.accept = "audio/*,.wav,.mp3,.ogg,.flac";
    fileInp.className = "hidden";
    fileInp.addEventListener("change", async () => {
      const f = fileInp.files?.[0];
      if (!f) return;
      try {
        await studio.importUserSample(f);
        onSongMutated?.("Sample Imported");
        render();
      } catch (err) {
        recStatusText = `นำเข้าไฟล์เสียงไม่สำเร็จ: ${err.message}`;
        render();
      }
    });

    const impBtn = document.createElement("button");
    impBtn.type = "button";
    impBtn.className = "btn ghost full small";
    impBtn.textContent = "⬆ นำเข้าไฟล์ .WAV / .MP3 ลงไทม์ไลน์";
    impBtn.addEventListener("click", () => fileInp.click());

    smplCol.append(smplHead, fileInp, impBtn);

    if (studio.userSample) {
      const us = studio.userSample;
      const metaBox = document.createElement("div");
      metaBox.className = "smpl-info";
      metaBox.innerHTML = `<strong>${us.name}</strong><span class="tiny-lbl">${us.durationSec.toFixed(1)}s · Sync → ${song?.meta.bpm || 120} BPM</span>`;

      const ctrlGrid = document.createElement("div");
      ctrlGrid.className = "vox-fx-grid";

      const bpmLbl = document.createElement("label");
      bpmLbl.className = "fx-mini";
      bpmLbl.innerHTML = `<span>Orig BPM <em>${us.originalBpm}</em></span>`;
      const bpmIn = document.createElement("input");
      bpmIn.type = "number"; bpmIn.min = "50"; bpmIn.max = "200"; bpmIn.value = String(us.originalBpm);
      bpmIn.className = "ed-select tiny";
      bpmIn.addEventListener("change", () => {
        studio.updateUserSample({ originalBpm: Math.max(50, Math.min(200, Number(bpmIn.value) || 120)) });
        onSongMutated?.("Sample BPM Align");
        render();
      });
      bpmLbl.appendChild(bpmIn);

      const keyLbl = document.createElement("label");
      keyLbl.className = "fx-mini";
      keyLbl.innerHTML = `<span>Key Shift <em>${us.semitoneShift > 0 ? "+" : ""}${us.semitoneShift} st</em></span>`;
      const keyIn = document.createElement("input");
      keyIn.type = "range"; keyIn.min = "-12"; keyIn.max = "12"; keyIn.step = "1"; keyIn.value = String(us.semitoneShift || 0);
      keyIn.addEventListener("input", () => {
        const v = Number(keyIn.value);
        keyLbl.querySelector("em").textContent = `${v > 0 ? "+" : ""}${v} st`;
        studio.updateUserSample({ semitoneShift: v });
      });
      keyLbl.appendChild(keyIn);

      const startLbl = document.createElement("label");
      startLbl.className = "fx-mini";
      startLbl.innerHTML = `<span>Start Sec <em>${us.startSec.toFixed(1)}s</em></span>`;
      const startIn = document.createElement("input");
      startIn.type = "range"; startIn.min = "0"; startIn.max = String(Math.floor(song?.meta.durationSec || 60)); startIn.step = "0.5"; startIn.value = String(us.startSec || 0);
      startIn.addEventListener("input", () => {
        const v = Number(startIn.value);
        startLbl.querySelector("em").textContent = `${v.toFixed(1)}s`;
        studio.updateUserSample({ startSec: v });
        onSongMutated?.("Sample Start");
      });
      startLbl.appendChild(startIn);

      const actRow = document.createElement("div");
      actRow.className = "vox-btn-row";
      const loopBtn = document.createElement("button");
      loopBtn.type = "button";
      loopBtn.className = `btn ghost tiny${us.loop ? " active-pill" : ""}`;
      loopBtn.textContent = us.loop ? "↻ Loop ON" : "↻ Loop Off";
      loopBtn.addEventListener("click", () => { studio.updateUserSample({ loop: !us.loop }); render(); });

      const clrBtn = document.createElement("button");
      clrBtn.type = "button"; clrBtn.className = "btn ghost tiny"; clrBtn.textContent = "ลบ Sample";
      clrBtn.addEventListener("click", () => { studio.clearUserSample(); onSongMutated?.("Clear Sample"); render(); });
      actRow.append(loopBtn, clrBtn);

      ctrlGrid.append(bpmLbl, keyLbl, startLbl);
      smplCol.append(metaBox, ctrlGrid, actRow);
    } else {
      const hint = document.createElement("div");
      hint.className = "tiny-lbl";
      hint.textContent = "รองรับลากไฟล์เสียงวางบนไทม์ไลน์โดยตรง พร้อมตรวจจับ BPM อัตโนมัติและปรับคีย์เข้ากับเพลง";
      smplCol.appendChild(hint);
    }

    wrap.append(micCol, vfxCol, smplCol);
    rootEl.appendChild(wrap);
  }

  render();
  return { render };
}
