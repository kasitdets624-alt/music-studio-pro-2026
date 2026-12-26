// Multitrack Arrangement Timeline (Suno Studio 2.0 + BandLab Studio style)
// วาดคลื่นเสียงจริง SF3 (Keys / Guitar / Strings) + MIDI Note/Hit Clips + Section Ruler (คลิกข้าม / ดับเบิลคลิกลูปท่อน) + Playhead Scrubbing

import { STEMS_META } from "../audio/spatial-studio.js";

export function createTimelineView({ rootEl, studio, onSelectStem, onSeek, onSectionLoop, getSelectedStem }) {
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

  const LANE_H = 44;

  function renderStructure() {
    rootEl.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "tl-wrap";

    // Top-left zoom controls corner
    const headCol = document.createElement("div");
    headCol.className = "tl-headers";

    const corner = document.createElement("div");
    corner.className = "tl-corner";
    const zLbl = document.createElement("span");
    zLbl.className = "tl-corner-lbl";
    zLbl.textContent = "แทร็ก 8 สเต็ม";
    const zBtns = document.createElement("div");
    zBtns.className = "tl-zoom-btns";
    for (const [val, txt] of [[1, "Fit"], [1.6, "1.6×"], [2.5, "2.5×"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `tl-zbtn${zoom === val ? " active" : ""}`;
      b.textContent = txt;
      b.addEventListener("click", () => {
        zoom = val;
        for (const x of zBtns.querySelectorAll(".tl-zbtn")) x.classList.toggle("active", x === b);
        drawCanvas();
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

    const lanesBox = document.createElement("div");
    lanesBox.className = "tl-lanes";
    canvas = document.createElement("canvas");
    canvas.className = "tl-canvas";
    loopShadeEl = document.createElement("div");
    loopShadeEl.className = "tl-loop-shade hidden";
    playheadEl = document.createElement("div");
    playheadEl.className = "tl-playhead";
    lanesBox.append(canvas, loopShadeEl, playheadEl);

    // Click & drag scrubbing on canvas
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
    lanesBox.addEventListener("pointerup", () => {
      isScrubbing = false;
    });
    lanesBox.addEventListener("pointercancel", () => {
      isScrubbing = false;
    });

    stageEl.append(rulerEl, chordStripEl, lanesBox);
    scrollEl.appendChild(stageEl);
    wrap.append(headCol, scrollEl);
    rootEl.appendChild(wrap);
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

      b.addEventListener("click", () => onSeek(sec.startSec));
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

    // Background lanes + selection highlight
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
      g.beginPath();
      g.moveTo(0, y + LANE_H - 0.5);
      g.lineTo(w, y + LANE_H - 0.5);
      g.stroke();
    });

    // Bar & Section vertical grid lines
    for (let bar = 0; bar <= totalBars; bar++) {
      const x = (bar * m.secPerBar / dur) * w;
      const isMajor = bar % 4 === 0;
      g.strokeStyle = isMajor ? "rgba(148, 163, 184, 0.16)" : "rgba(148, 163, 184, 0.06)";
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
    }

    const drawWaveform = (peaks, yTop, color, alpha = 0.72) => {
      if (!peaks || !peaks.length) return;
      const mid = yTop + LANE_H / 2;
      const maxAmp = LANE_H * 0.36;
      g.fillStyle = color;
      g.globalAlpha = alpha;
      const bw = Math.max(1.2, w / peaks.length);
      for (let i = 0; i < peaks.length; i++) {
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
        g.globalAlpha = 0.16;
        g.beginPath();
        g.roundRect(x + 1, yTop + 4, cw, LANE_H - 8, 5);
        g.fill();
        g.globalAlpha = 0.45;
        g.strokeStyle = color;
        g.lineWidth = 1;
        g.stroke();
        g.globalAlpha = 1;
        if (label && cw > 42) {
          g.fillStyle = "rgba(255,255,255,0.75)";
          g.font = "600 9px system-ui, sans-serif";
          g.fillText(label, x + 6, yTop + 13);
        }
      }
    };

    const secRegions = m.sections.map((s) => [s.startSec, s.endSec, s.shortLabel]);

    STEMS_META.forEach((sm, idx) => {
      const yTop = idx * LANE_H;
      drawClipBoxes(yTop, sm.color, secRegions);

      if (sm.id === "keys") {
        drawWaveform(studio.stemPeaks.keys, yTop, sm.color, 0.80);
      } else if (sm.id === "guitar") {
        drawWaveform(studio.stemPeaks.guitar, yTop, sm.color, 0.80);
      } else if (sm.id === "pads") {
        drawWaveform(studio.stemPeaks.strings, yTop, sm.color, 0.72);
        // Layer synth pad energy envelope
        g.fillStyle = "#e879f9";
        g.globalAlpha = 0.28;
        for (const p of currentSong.pads) {
          const x = (p.time / dur) * w;
          const pw = Math.max(2, (p.dur / dur) * w);
          const ph = p.vel * (LANE_H - 18);
          g.fillRect(x, yTop + LANE_H - 8 - ph, pw, ph);
        }
        g.globalAlpha = 1;
      } else if (sm.id === "drums") {
        for (const ev of currentSong.drums) {
          const x = (ev.time / dur) * w;
          const isKick = ev.type === "kick";
          const isBack = ev.type === "snare" || ev.type === "clap" || ev.type === "rim";
          g.fillStyle = isKick ? "#38bdf8" : isBack ? "#f8fafc" : "rgba(56, 189, 248, 0.55)";
          const bh = (isKick ? 14 : isBack ? 10 : 6) * (0.5 + ev.vel * 0.5);
          const by = isKick ? yTop + LANE_H - 6 - bh : isBack ? yTop + 18 : yTop + 8;
          g.fillRect(x, by, isKick ? 2 : 1.4, bh);
        }
      } else if (sm.id === "bass") {
        g.fillStyle = sm.color;
        for (const n of currentSong.bass) {
          const x = (n.time / dur) * w;
          const nw = Math.max(2, (n.dur / dur) * w - 1);
          const pitchNorm = Math.max(0, Math.min(1, (n.midi - 28) / 26));
          const ny = yTop + LANE_H - 10 - pitchNorm * (LANE_H - 20);
          g.globalAlpha = n.glide ? 0.95 : 0.78;
          g.fillRect(x, ny, nw, 4);
        }
        g.globalAlpha = 1;
      } else if (sm.id === "lead") {
        g.fillStyle = sm.color;
        for (const n of currentSong.lead) {
          const x = (n.time / dur) * w;
          const nw = Math.max(2.2, (n.dur / dur) * w - 0.5);
          const pitchNorm = Math.max(0, Math.min(1, (n.midi - 58) / 28));
          const ny = yTop + LANE_H - 9 - pitchNorm * (LANE_H - 18);
          g.fillRect(x, ny, nw, 3.8);
        }
      } else if (sm.id === "arp") {
        g.fillStyle = sm.color;
        for (const n of currentSong.arp) {
          const x = (n.time / dur) * w;
          const pitchNorm = Math.max(0, Math.min(1, (n.midi - 68) / 20));
          const ny = yTop + LANE_H - 8 - pitchNorm * (LANE_H - 16);
          g.fillRect(x, ny, 2.2, 2.2);
        }
      } else if (sm.id === "fx") {
        for (const f of currentSong.fx) {
          const x = (f.time / dur) * w;
          const fw = Math.max(4, (f.dur / dur) * w);
          g.fillStyle = f.type === "subDrop" ? "#ef4444" : "#fb923c";
          g.globalAlpha = 0.6;
          g.beginPath();
          if (f.type === "riser" || f.type === "reverseCrash") {
            g.moveTo(x, yTop + LANE_H - 6);
            g.lineTo(x + fw, yTop + 10);
            g.lineTo(x + fw, yTop + LANE_H - 6);
          } else {
            g.moveTo(x, yTop + 10);
            g.lineTo(x + fw, yTop + LANE_H - 6);
            g.lineTo(x, yTop + LANE_H - 6);
          }
          g.closePath();
          g.fill();
          g.globalAlpha = 1;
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

    // Loop region visual shading
    if (studio.loopRegion) {
      loopShadeEl.classList.remove("hidden");
      loopShadeEl.style.left = `${(studio.loopRegion.startSec / dur) * 100}%`;
      loopShadeEl.style.width = `${((studio.loopRegion.endSec - studio.loopRegion.startSec) / dur) * 100}%`;
    } else {
      loopShadeEl.classList.add("hidden");
    }

    // Active section highlight in ruler
    let curSecId = currentSong.meta.sections[0]?.id;
    for (const s of currentSong.meta.sections) if (curTime >= s.startSec) curSecId = s.id;
    if (curSecId !== lastCurSecId) {
      lastCurSecId = curSecId;
      for (const b of rulerEl.querySelectorAll(".tl-sec-block")) {
        b.classList.toggle("active", b.dataset.secId === curSecId);
        b.classList.toggle("looping", Boolean(studio.loopRegion && studio.loopRegion.sectionId === b.dataset.secId));
      }
    } else if (studio.loopRegion) {
      for (const b of rulerEl.querySelectorAll(".tl-sec-block")) {
        b.classList.toggle("looping", studio.loopRegion.sectionId === b.dataset.secId);
      }
    }

    // Live track peak meters
    for (const [id, obj] of headerRows.entries()) {
      const lv = levels?.[id] || 0;
      obj.meterFill.style.width = `${Math.round(lv * 100)}%`;
    }
  }

  renderStructure();
  window.addEventListener("resize", () => drawCanvas());

  return {
    setSong(song) {
      currentSong = song;
      lastCurSecId = null;
      buildRulerAndChords();
      syncControls();
      syncSelected();
      drawCanvas();
    },
    redraw: drawCanvas,
    syncControls,
    syncSelected,
    updateFrame,
  };
}
