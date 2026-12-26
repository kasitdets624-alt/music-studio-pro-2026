// ระบบเสียง 2026 Hybrid Spatial Studio (Pro Complete Edition):
// - 4 Real Acoustic SF3 Stems @ 48kHz (Keys + Guitar + Strings/Choir + Acoustic Drum Kit) + Modern DSP (Drums/808/Pads/Lead/Arp/FX)
// - Dedicated Vocal/Mic Track (Take Lanes / Comping, Key-Locked Auto-Tune, De-Esser, Doubler/Harmony, Hum-to-Melody)
// - Dedicated User Audio/Sample Track (WAV/MP3 import with BPM & Key alignment)
// - Per-stem 5-Band Visual Parametric EQ + Reorderable Modular FX Rack (with GR Meter) + Guitar Amp/Cab IR
// - Group Buses (Drum Bus + Parallel NY Compression, Music Bus, Vocal Bus, Bass Bus)
// - Timeline Automation (Filter Cutoff, Volume, Pan, Reverb Throw, Tape Stop / Beat Repeat / Glitch)
// - Mastering Target Presets (Spotify -14, Apple -16, Club -8, Atmos -18 LUFS) + Reference Track A/B Comparison

import {
  createStudioIR,
  makeWarmSatCurve,
  scheduleModernArp,
  scheduleModernBass,
  scheduleModernDrums,
  scheduleModernLead,
  scheduleModernPads,
  schedulePerformanceFx,
  scheduleTransitions,
  triggerLiveChord,
  triggerLiveDrum,
  triggerLiveNote,
} from "./dsp-2026.js";
import {
  MASTERING_PRESETS,
  applyMasteringTarget,
  buildTrackFxChain,
  createDefaultEqBands,
  createDefaultFxRack,
  createDefaultVocalFx,
} from "./fx-rack.js";
import { scheduleMetronomeClick } from "./midi-input.js";
import {
  correctVocalPitchBuffer,
  detectPitchTimeline,
  estimateAudioBpm,
  midiToFreq,
  suggestChordsForMelody,
} from "./pitch-engine.js";
import { LAYOUT_SPECS, encodeWaveExtensible, measureMasteringStats } from "./wav-hires.js";

export const STEMS_META = [
  { id: "drums", label: "กลอง 2026 / Acoustic", short: "DRUM", icon: "🥁", color: "#38bdf8", desc: "Hybrid Kit + SF3 Acoustic", bus: "drums" },
  { id: "bass", label: "เบส 808/Reese", short: "BASS", icon: "🔊", color: "#818cf8", desc: "Sub <130Hz Mono", bus: "bass" },
  { id: "keys", label: "เปียโน/Rhodes/ไทย", short: "KEYS", icon: "🎹", color: "#10b981", desc: "SF3 48kHz Real Stem", bus: "music" },
  { id: "guitar", label: "กีตาร์ + Amp/Cab IR", short: "GTR", icon: "🎸", color: "#f59e0b", desc: "SF3 + Amp/Cab Sim", bus: "music" },
  { id: "pads", label: "Pads + Strings/ซอ", short: "PADS", icon: "🎻", color: "#c084fc", desc: "Juno + SF3 Strings", bus: "music" },
  { id: "lead", label: "Lead / Synth Vox", short: "LEAD", icon: "🎶", color: "#f43f5e", desc: "3-Formant + Vibrato", bus: "vocal" },
  { id: "vocal", label: "ร้อง / Mic Takes", short: "VOX", icon: "🎤", color: "#ec4899", desc: "Mic Rec + Auto-Tune", bus: "vocal" },
  { id: "sample", label: "Audio / Sample", short: "SMPL", icon: "📼", color: "#14b8a6", desc: "WAV/MP3 BPM+Key Sync", bus: "music" },
  { id: "arp", label: "3D Orbiting Arp", short: "ARP", icon: "✨", color: "#22d3ee", desc: "หมุนรอบหัว 360°", bus: "music" },
  { id: "fx", label: "Transition / Glitch", short: "FX", icon: "🌊", color: "#fb923c", desc: "Risers / Tape Stop", bus: "music" },
];

const SR = 48000;

function makeBufferFromLR(ctx, L, R) {
  if (!L || !R || !L.length) return null;
  const buf = ctx.createBuffer(2, L.length, SR);
  buf.getChannelData(0).set(L);
  buf.getChannelData(1).set(R);
  return buf;
}

function makeMonoBuffer(ctx, data, sampleRate = SR) {
  if (!data || !data.length) return null;
  const buf = ctx.createBuffer(1, data.length, sampleRate);
  buf.getChannelData(0).set(data);
  return buf;
}

export function computeAudioPeaks(L, R = null, buckets = 600) {
  const out = new Float32Array(buckets);
  const len = L?.length || 0;
  if (!len) return out;
  const step = len / buckets;
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(len, Math.max(start + 1, Math.floor((b + 1) * step)));
    let peak = 0;
    const stride = Math.max(1, Math.floor((end - start) / 48));
    for (let i = start; i < end; i += stride) {
      const vl = Math.abs(L[i]);
      const vr = R ? Math.abs(R[i]) : vl;
      const v = Math.max(vl, vr);
      if (v > peak) peak = v;
    }
    out[b] = peak;
  }
  return out;
}

/** ตั้ง Sidechain Ducking Gain ตามจังหวะ kickTimes */
function applySidechain(gainParam, kickTimes, startOffset, playBaseTime, depth01, maxDuckFrac, releaseSec = 0.16) {
  if (depth01 <= 0.01) return;
  const dip = Math.max(0.18, 1 - depth01 * maxDuckFrac);
  const kicks = kickTimes.filter((kt) => kt >= startOffset - 0.02);
  gainParam.setValueAtTime(1.0, playBaseTime);
  for (let i = 0; i < kicks.length; i++) {
    const t = playBaseTime + Math.max(0, kicks[i] - startOffset);
    const nextT = i + 1 < kicks.length ? playBaseTime + (kicks[i + 1] - startOffset) : t + 1.0;
    const relEnd = Math.min(nextT - 0.004, t + releaseSec);
    if (relEnd <= t + 0.01) continue;
    gainParam.setValueAtTime(1.0, Math.max(playBaseTime, t - 0.002));
    gainParam.linearRampToValueAtTime(dip, t + 0.005);
    gainParam.linearRampToValueAtTime(1.0, relEnd);
  }
}

/** Schedule sorted automation breakpoints [{ time, value }] onto an AudioParam */
function scheduleAutomationLane(param, points, defaultVal, minVal, maxVal, startOffset, playBaseTime, exponential = false) {
  if (!param) return;
  const clamp = (v) => Math.max(minVal, Math.min(maxVal, v));
  if (!Array.isArray(points) || !points.length) {
    param.setValueAtTime(clamp(defaultVal), playBaseTime);
    return;
  }
  const sorted = points.slice().sort((a, b) => a.time - b.time);
  // Interpolate value at startOffset
  let initVal = sorted[0].value;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].time <= startOffset) {
      initVal = sorted[i].value;
      if (i + 1 < sorted.length && sorted[i + 1].time > startOffset) {
        const span = Math.max(1e-4, sorted[i + 1].time - sorted[i].time);
        const frac = (startOffset - sorted[i].time) / span;
        initVal = sorted[i].value + (sorted[i + 1].value - sorted[i].value) * frac;
      }
    }
  }
  param.setValueAtTime(clamp(initVal), playBaseTime);
  for (const pt of sorted) {
    if (pt.time <= startOffset) continue;
    const when = playBaseTime + (pt.time - startOffset);
    const val = clamp(pt.value);
    if (exponential) param.exponentialRampToValueAtTime(Math.max(1e-4, val), when);
    else param.linearRampToValueAtTime(val, when);
  }
}

function defaultStemGain(id) {
  return id === "drums" ? 1.05 : id === "bass" ? 1.0 : id === "lead" ? 1.05 : id === "vocal" ? 1.08 : 0.92;
}

/** สร้างกราฟเสียง 2026 Spatial Studio (ใช้ทั้ง Live AudioContext และ Offline Export) */
export function buildSpatialGraph(ctx, song, stemsBuffers, opts = {}) {
  const {
    layout = "binaural",
    isOffline = false,
    startOffset = 0,
    playBaseTime = 0,
    sidechainAmount = song.meta.sidechainDefault ?? 0.6,
    stereoWidth = 1.15,
    reverbDepth = 0.85,
    orbitEnabled = true,
    masterGainVal = 1.0,
    acousticDrumBlend = 0.35,
    masterPreset = "spotify",
    buses = { drums: 1.0, parallelDrumComp: 0.30, music: 1.0, vocal: 1.0, bass: 1.0 },
    guitarCab = "off",
    vocalFx = createDefaultVocalFx(),
    vocalTakes = [],
    userSample = null,
    metronomeEnabled = false,
    stemOverrides = {},
    soloStemId = null,
    refTrack = null,
    referenceABActive = false,
  } = opts;

  const stopList = [];
  const meta = song.meta;
  const auto = song.automation || {};
  const mPreset = MASTERING_PRESETS[masterPreset] || MASTERING_PRESETS.spotify;

  // 1. 3 Convolution Reverb Buses + Dedicated Automation Reverb Throw Bus
  const makeRevBus = (type) => {
    const inp = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.buffer = createStudioIR(ctx, type);
    const ret = ctx.createGain();
    ret.gain.value = Math.max(0, Math.min(1.6, reverbDepth));
    inp.connect(conv);
    conv.connect(ret);
    return { inp, ret, conv };
  };
  const revPlate = makeRevBus("plate");
  const revRoom = makeRevBus("room");
  const revHall = makeRevBus("hall");
  const hallDuck = ctx.createGain();
  revHall.ret.connect(hallDuck);
  applySidechain(hallDuck.gain, song.kickTimes, startOffset, playBaseTime, sidechainAmount, 0.45, 0.19);

  // Automated Reverb Throw Bus (feeds revHall when automation points spike!)
  const revThrowIn = ctx.createGain();
  const revThrowGain = ctx.createGain();
  scheduleAutomationLane(revThrowGain.gain, auto.reverbThrow, 0.0, 0.0, 1.4, startOffset, playBaseTime, false);
  revThrowIn.connect(revThrowGain);
  revThrowGain.connect(revHall.inp);

  // 2. Per-Stem Channel Strips (5-Band Parametric EQ + Reorderable Modular FX Rack + Automation Vol/Pan + Bus Routing + Meter)
  const effectiveOverrides = soloStemId
    ? Object.fromEntries(STEMS_META.map((sm) => [sm.id, { ...(stemOverrides[sm.id] || {}), solo: sm.id === soloStemId, muted: sm.id !== soloStemId }]))
    : stemOverrides;
  const anySolo = Object.values(effectiveOverrides).some((s) => s?.solo);
  const stems = {};

  const busGainOf = (busName) => Math.max(0, Math.min(1.8, buses?.[busName] ?? 1.0));

  for (const sm of STEMS_META) {
    const id = sm.id;
    const ov = effectiveOverrides[id] || {};
    const defSp = meta.spatialMap[id] || { x: 0, y: 0, z: -1, reverb: "room", wet: 0.3 };

    const rawIn = ctx.createGain();
    const duckNode = ctx.createGain();
    if (id === "bass") applySidechain(duckNode.gain, song.kickTimes, startOffset, playBaseTime, sidechainAmount, 0.48, 0.13);
    else if (id === "pads") applySidechain(duckNode.gain, song.kickTimes, startOffset, playBaseTime, sidechainAmount, 0.60, 0.18);
    else if (id === "keys" || id === "guitar") applySidechain(duckNode.gain, song.kickTimes, startOffset, playBaseTime, sidechainAmount, 0.28, 0.14);

    rawIn.connect(duckNode);

    // Parallel Drum Compression Stage (New York Style Smash Bus on Drums!)
    let fxInput = duckNode;
    let parDryGain = null;
    let parWetGain = null;
    if (id === "drums") {
      const parAmt = Math.max(0, Math.min(1, buses?.parallelDrumComp ?? 0.3));
      const drumSum = ctx.createGain();
      parDryGain = ctx.createGain();
      parDryGain.gain.value = 1.0;
      const smashComp = ctx.createDynamicsCompressor();
      smashComp.threshold.value = -28;
      smashComp.knee.value = 4;
      smashComp.ratio.value = 8;
      smashComp.attack.value = 0.004;
      smashComp.release.value = 0.085;
      const smashSat = ctx.createWaveShaper();
      smashSat.curve = makeWarmSatCurve(1.8, 0.16);
      parWetGain = ctx.createGain();
      parWetGain.gain.value = parAmt * 0.65;

      duckNode.connect(parDryGain);
      parDryGain.connect(drumSum);
      duckNode.connect(smashComp);
      smashComp.connect(smashSat);
      smashSat.connect(parWetGain);
      parWetGain.connect(drumSum);
      fxInput = drumSum;
    }

    // 5-Band Parametric EQ + Modular Reorderable FX Rack + Guitar Amp/Cab IR + Vocal FX Chain
    const fxOut = ctx.createGain();
    const fxChain = buildTrackFxChain(ctx, fxInput, fxOut, {
      eqBands: ov.eqBands || createDefaultEqBands(),
      legacyEq: { eqLow: ov.eqLow ?? 0, eqMid: ov.eqMid ?? 0, eqHigh: ov.eqHigh ?? 0 },
      fxRack: ov.fxRack || createDefaultFxRack(),
      fxRackBypass: Boolean(ov.fxRackBypass),
      bpm: meta.bpm,
      playBaseTime,
      stopList,
      isGuitar: id === "guitar",
      guitarCab,
      isVocal: id === "vocal",
      vocalFx,
    });

    // Automation Volume & Pan Nodes
    const autoGain = ctx.createGain();
    scheduleAutomationLane(autoGain.gain, auto.volume?.[id], 1.0, 0.0, 1.6, startOffset, playBaseTime, false);
    const autoPan = ctx.createStereoPanner();
    scheduleAutomationLane(autoPan.pan, auto.pan?.[id], 0.0, -1.0, 1.0, startOffset, playBaseTime, false);

    // Strip Fader * Group Bus Trim
    const stripGain = ctx.createGain();
    const muted = Boolean(ov.muted || (anySolo && !ov.solo));
    const volMult = (ov.gain ?? defaultStemGain(id)) * busGainOf(sm.bus);
    stripGain.gain.value = muted ? 0 : volMult;

    fxOut.connect(autoGain);
    autoGain.connect(autoPan);
    autoPan.connect(stripGain);

    // Feed lead/vocal/keys into Reverb Throw bus for automated reverb throws
    if (id === "lead" || id === "vocal" || id === "keys") {
      stripGain.connect(revThrowIn);
    }

    let meter = null;
    if (!isOffline) {
      meter = ctx.createAnalyser();
      meter.fftSize = 256;
      meter.smoothingTimeConstant = 0.6;
      stripGain.connect(meter);
    }

    const wetLvl = muted ? 0 : (id === "vocal" ? (vocalFx?.reverbThrow ?? defSp.wet ?? 0.3) : (ov.wet ?? defSp.wet ?? 0.25));
    const sendGain = ctx.createGain();
    sendGain.gain.value = defSp.reverb === "none" ? 0 : wetLvl;
    if (defSp.reverb !== "none") {
      stripGain.connect(sendGain);
      if (defSp.reverb === "plate") sendGain.connect(revPlate.inp);
      else if (defSp.reverb === "hall") sendGain.connect(revHall.inp);
      else sendGain.connect(revRoom.inp);
    }

    stems[id] = {
      id,
      bus: sm.bus,
      rawIn,
      out: stripGain,
      fxChain,
      stripGain,
      sendGain,
      parWetGain,
      reverbBus: defSp.reverb,
      defaultWet: defSp.wet ?? 0.25,
      meter,
      pos: { x: ov.x ?? defSp.x, y: ov.y ?? defSp.y, z: ov.z ?? defSp.z },
      orbit: Boolean(defSp.orbit && orbitEnabled),
    };
  }

  // 3. Schedule Acoustic SF3 Stems (Keys + Guitar + Strings + Acoustic Drums Blend)
  const startAcousticStem = (buf, dest, hpfHz = 110, gainMul = 1.0) => {
    if (!buf || gainMul <= 0.005) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = hpfHz;
    const g = ctx.createGain();
    g.gain.value = gainMul;
    src.connect(hpf);
    hpf.connect(g);
    g.connect(dest);
    const offset = Math.max(0, Math.min(buf.duration - 0.05, startOffset));
    src.start(playBaseTime, offset);
    stopList.push(src);
  };
  startAcousticStem(stemsBuffers.keys, stems.keys.rawIn, 110, 1.0);
  startAcousticStem(stemsBuffers.guitar, stems.guitar.rawIn, 120, 1.0);
  startAcousticStem(stemsBuffers.strings, stems.pads.rawIn, 145, 0.72);

  // Instant DSP fallback electric-keys chord layer while SF3 stems are still downloading/rendering
  if (!stemsBuffers?.keys && Array.isArray(song.pads) && song.pads.length) {
    const fbBus = ctx.createGain();
    fbBus.gain.value = 0.42;
    const fbLp = ctx.createBiquadFilter();
    fbLp.type = "lowpass";
    fbLp.frequency.value = 2400;
    fbLp.Q.value = 0.6;
    fbBus.connect(fbLp);
    fbLp.connect(stems.keys.rawIn);

    for (const p of song.pads) {
      const endT = (p.time || 0) + (p.dur || 0);
      if (endT <= startOffset) continue;
      const when = playBaseTime + Math.max(0, (p.time || 0) - startOffset);
      const cutIn = Math.max(0, startOffset - (p.time || 0));
      const dur = Math.max(0.12, (p.dur || 0.8) - cutIn);
      const midis = (p.midis || []).slice(0, 4);
      const perVoice = (p.vel ?? 0.6) * (0.28 / Math.max(1, midis.length));
      for (let i = 0; i < midis.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = i % 2 === 0 ? "triangle" : "sine";
        osc.frequency.setValueAtTime(midiToFreq(midis[i]), when);
        const vg = ctx.createGain();
        const atk = Math.min(0.06, dur * 0.25);
        const rel = Math.min(0.14, dur * 0.3);
        vg.gain.setValueAtTime(0.0001, when);
        vg.gain.linearRampToValueAtTime(perVoice, when + atk);
        vg.gain.setValueAtTime(perVoice * 0.72, Math.max(when + atk, when + dur - rel));
        vg.gain.exponentialRampToValueAtTime(0.0001, when + dur);
        osc.connect(vg);
        vg.connect(fbBus);
        osc.start(when);
        osc.stop(when + dur + 0.03);
        stopList.push(osc);
      }
    }
  }

  // Hybrid Drum Realism: Blend Real SF3 Acoustic Drum Kit + Modern 2026 Round-Robin DSP
  const acBlend = Math.max(0, Math.min(1, acousticDrumBlend));
  if (stemsBuffers.drumsAcoustic && acBlend > 0.02) {
    startAcousticStem(stemsBuffers.drumsAcoustic, stems.drums.rawIn, 35, acBlend * 0.92);
  }
  const dspDrumGain = ctx.createGain();
  dspDrumGain.gain.value = Math.max(0.2, 1.0 - acBlend * 0.55);
  dspDrumGain.connect(stems.drums.rawIn);
  scheduleModernDrums(ctx, dspDrumGain, song.drums, startOffset, playBaseTime, stopList, meta.drumStyle || "rnb2026", meta.durationSec);

  scheduleModernBass(ctx, stems.bass.rawIn, song.bass, meta.bassStyle, startOffset, playBaseTime, stopList);
  scheduleModernPads(ctx, stems.pads.rawIn, song.pads, meta.padStyle, startOffset, playBaseTime, stopList);
  scheduleModernLead(ctx, stems.lead.rawIn, song.lead, meta.leadStyle, meta.bpm, startOffset, playBaseTime, stopList);

  // 3B. Schedule Vocal Takes (Active Comping Takes + Optional Auto-Tune Harmony Layer)
  for (const take of vocalTakes || []) {
    if (!take || !take.active || take.muted) continue;
    const data = take.correctedData || take.rawData;
    if (!data || !data.length) continue;
    const tBuf = makeMonoBuffer(ctx, data, take.sampleRate || SR);
    if (!tBuf) continue;
    const takeStart = take.startSec || 0;
    const takeDur = tBuf.duration;
    if (takeStart + takeDur <= startOffset) continue;

    const src = ctx.createBufferSource();
    src.buffer = tBuf;
    const g = ctx.createGain();
    g.gain.value = 0.96;
    src.connect(g);
    g.connect(stems.vocal.rawIn);

    if (startOffset <= takeStart) {
      src.start(playBaseTime + (takeStart - startOffset), 0);
    } else {
      src.start(playBaseTime, Math.min(takeDur - 0.02, startOffset - takeStart));
    }
    stopList.push(src);

    // Optional Harmony Voice (+3rd / +5th)
    if (take.harmonyData && vocalFx?.harmonyMode && vocalFx.harmonyMode !== "off") {
      const hBuf = makeMonoBuffer(ctx, take.harmonyData, take.sampleRate || SR);
      if (hBuf) {
        const hSrc = ctx.createBufferSource();
        hSrc.buffer = hBuf;
        const hPan = ctx.createStereoPanner();
        hPan.pan.value = 0.35;
        const hG = ctx.createGain();
        hG.gain.value = 0.42;
        hSrc.connect(hPan);
        hPan.connect(hG);
        hG.connect(stems.vocal.rawIn);
        if (startOffset <= takeStart) hSrc.start(playBaseTime + (takeStart - startOffset), 0);
        else hSrc.start(playBaseTime, Math.min(hBuf.duration - 0.02, startOffset - takeStart));
        stopList.push(hSrc);
      }
    }
  }

  // 3C. Schedule Imported User Audio / Sample Track (BPM + Key Aligned)
  if (userSample && userSample.rawL && userSample.rawL.length) {
    const sBuf = makeBufferFromLR(ctx, userSample.rawL, userSample.rawR || userSample.rawL);
    if (sBuf) {
      const bpmRatio = (meta.bpm || 120) / Math.max(50, userSample.originalBpm || meta.bpm || 120);
      const pitchRatio = Math.pow(2, (userSample.semitoneShift || 0) / 12);
      const rate = Math.max(0.5, Math.min(2.0, bpmRatio * pitchRatio));
      const clipStart = userSample.startSec || 0;
      const trimStart = Math.max(0, userSample.trimStart || 0);
      const trimEnd = userSample.trimEnd > trimStart ? Math.min(sBuf.duration, userSample.trimEnd) : sBuf.duration;
      const clipDur = Math.max(0.05, (trimEnd - trimStart) / rate);

      if (userSample.loop || clipStart + clipDur > startOffset) {
        const src = ctx.createBufferSource();
        src.buffer = sBuf;
        src.playbackRate.setValueAtTime(rate, playBaseTime);
        if (userSample.loop) {
          src.loop = true;
          src.loopStart = trimStart;
          src.loopEnd = trimEnd;
        }
        const g = ctx.createGain();
        g.gain.value = userSample.gain ?? 0.9;
        src.connect(g);
        g.connect(stems.sample.rawIn);

        if (startOffset <= clipStart) {
          src.start(playBaseTime + (clipStart - startOffset), trimStart, userSample.loop ? Math.max(0.1, meta.durationSec - clipStart) : trimEnd - trimStart);
        } else if (userSample.loop) {
          const loopedOff = trimStart + (((startOffset - clipStart) * rate) % Math.max(0.05, trimEnd - trimStart));
          src.start(playBaseTime, loopedOff, Math.max(0.1, meta.durationSec - startOffset));
        } else {
          const off = trimStart + (startOffset - clipStart) * rate;
          if (off < trimEnd - 0.02) src.start(playBaseTime, off, trimEnd - off);
        }
        stopList.push(src);
      }
    }
  }

  // 4. Spatial Routing + Master Automation Filter + Performance FX Gate + Reference Track A/B
  const panners = {};
  let analyser = null;
  let analyserL = null;
  let analyserR = null;
  let masterTrim = null;
  let widthGainNode = null;
  let masterFilter = null;
  let musicGate = null;
  let mixABGain = null;
  let refABGain = null;

  const attach2ChMaster = (stereoSource) => {
    // Master Filter Cutoff Automation + Tape Stop / Beat Repeat / Glitch Performance Gate
    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.Q.value = 0.85;
    scheduleAutomationLane(masterFilter.frequency, auto.filterCutoff, 19500, 140, 19500, startOffset, playBaseTime, true);

    musicGate = ctx.createGain();
    musicGate.gain.setValueAtTime(1.0, playBaseTime);
    schedulePerformanceFx(ctx, masterFilter, musicGate, stems.fx.rawIn, auto.fxPerformance, meta.bpm, startOffset, playBaseTime, stopList);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = mPreset.compThresh;
    comp.knee.value = 10;
    comp.ratio.value = mPreset.compRatio;
    comp.attack.value = 0.018;
    comp.release.value = 0.14;

    const sat = ctx.createWaveShaper();
    sat.curve = makeWarmSatCurve(1.18, 0.08);
    sat.oversample = isOffline ? "4x" : "none";

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = mPreset.truePeakDb - 1.2;
    limiter.knee.value = 0.5;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05;

    masterTrim = ctx.createGain();
    const presetTrim = mPreset.id === "club" ? 1.08 : mPreset.id === "atmos" ? 0.72 : mPreset.id === "apple" ? 0.78 : 0.84;
    masterTrim.gain.value = presetTrim * masterGainVal;

    stereoSource.connect(masterFilter);
    masterFilter.connect(musicGate);
    musicGate.connect(comp);
    comp.connect(sat);
    sat.connect(limiter);
    limiter.connect(masterTrim);

    // Reference Track A/B Switcher (Live only — never pollutes offline export!)
    let finalOut = masterTrim;
    if (!isOffline) {
      const abSum = ctx.createGain();
      mixABGain = ctx.createGain();
      refABGain = ctx.createGain();
      const useRef = Boolean(referenceABActive && refTrack?.buffer);
      mixABGain.gain.value = useRef ? 0 : 1;
      refABGain.gain.value = useRef ? Math.pow(10, (refTrack?.gainMatchDb || 0) / 20) : 0;

      masterTrim.connect(mixABGain);
      mixABGain.connect(abSum);

      if (refTrack?.buffer) {
        const rSrc = ctx.createBufferSource();
        rSrc.buffer = refTrack.buffer;
        rSrc.loop = true;
        rSrc.connect(refABGain);
        refABGain.connect(abSum);
        rSrc.start(playBaseTime, startOffset % Math.max(0.2, refTrack.buffer.duration));
        stopList.push(rSrc);
      }

      // Live Metronome Clicks (if enabled during live playback)
      if (metronomeEnabled) {
        const metBus = ctx.createGain();
        metBus.gain.value = 0.55;
        metBus.connect(ctx.destination);
        const spBeat = 60 / Math.max(50, meta.bpm || 120);
        const bpb = meta.beatsPerBar || 4;
        const firstBeatIdx = Math.ceil(startOffset / spBeat);
        const maxBeatIdx = Math.min(firstBeatIdx + 320, Math.floor(meta.durationSec / spBeat));
        for (let b = firstBeatIdx; b <= maxBeatIdx; b++) {
          const when = playBaseTime + (b * spBeat - startOffset);
          if (when >= playBaseTime) scheduleMetronomeClick(ctx, metBus, when, b % bpb === 0);
        }
      }

      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.80;
      const sp = ctx.createChannelSplitter(2);
      analyserL = ctx.createAnalyser();
      analyserL.fftSize = 512;
      analyserL.smoothingTimeConstant = 0.55;
      analyserR = ctx.createAnalyser();
      analyserR.fftSize = 512;
      analyserR.smoothingTimeConstant = 0.55;

      abSum.connect(analyser);
      analyser.connect(sp);
      sp.connect(analyserL, 0);
      sp.connect(analyserR, 1);
      analyser.connect(ctx.destination);
      finalOut = abSum;
    } else {
      masterTrim.connect(ctx.destination);
    }
    return finalOut;
  };

  if (layout === "2.0") {
    const mixBus = ctx.createGain();
    for (const s of Object.values(stems)) {
      const p = ctx.createStereoPanner();
      p.pan.value = s.id === "bass" || s.id === "drums" || s.id === "lead" || s.id === "vocal" ? 0 : Math.max(-0.95, Math.min(0.95, s.pos.x / 2.2));
      s.out.connect(p);
      p.connect(mixBus);
      panners[s.id] = p;
    }
    revPlate.ret.connect(mixBus);
    revRoom.ret.connect(mixBus);
    hallDuck.connect(mixBus);

    const split = ctx.createChannelSplitter(2);
    const merge = ctx.createChannelMerger(2);
    mixBus.connect(split);

    const mL = ctx.createGain(); mL.gain.value = 0.5;
    const mR = ctx.createGain(); mR.gain.value = 0.5;
    const mid = ctx.createGain();
    split.connect(mL, 0); split.connect(mR, 1);
    mL.connect(mid); mR.connect(mid);

    const sL = ctx.createGain(); sL.gain.value = 0.5;
    const sR = ctx.createGain(); sR.gain.value = -0.5;
    const sideIn = ctx.createGain();
    split.connect(sL, 0); split.connect(sR, 1);
    sL.connect(sideIn); sR.connect(sideIn);

    const sideHp1 = ctx.createBiquadFilter(); sideHp1.type = "highpass"; sideHp1.frequency.value = 135; sideHp1.Q.value = 0.707;
    const sideHp2 = ctx.createBiquadFilter(); sideHp2.type = "highpass"; sideHp2.frequency.value = 135; sideHp2.Q.value = 0.707;
    const sideAir = ctx.createBiquadFilter(); sideAir.type = "highshelf"; sideAir.frequency.value = 9000; sideAir.gain.value = 2.6;

    widthGainNode = ctx.createGain();
    widthGainNode.gain.setValueAtTime(stereoWidth * 0.92, playBaseTime);
    for (const sec of meta.sections) {
      if (sec.startSec >= startOffset) {
        widthGainNode.gain.linearRampToValueAtTime(stereoWidth * (sec.width || 1.0), playBaseTime + (sec.startSec - startOffset) + 0.08);
      }
    }

    sideIn.connect(sideHp1); sideHp1.connect(sideHp2); sideHp2.connect(sideAir); sideAir.connect(widthGainNode);
    const invSide = ctx.createGain(); invSide.gain.value = -1;
    widthGainNode.connect(invSide);

    mid.connect(merge, 0, 0);
    widthGainNode.connect(merge, 0, 0);
    mid.connect(merge, 0, 1);
    invSide.connect(merge, 0, 1);

    scheduleModernArp(ctx, stems.arp.rawIn, song.arp, startOffset, playBaseTime, stopList, null);
    scheduleTransitions(ctx, stems.fx.rawIn, song.fx, startOffset, playBaseTime, stopList);
    attach2ChMaster(merge);
  } else if (layout === "binaural") {
    const binSum = ctx.createGain();
    const mkHrtfNode = (x, y, z, rolloff = 0.72, model = "HRTF") => {
      const p = ctx.createPanner();
      p.panningModel = model;
      p.distanceModel = "inverse";
      p.refDistance = 1.1;
      p.maxDistance = 24;
      p.rolloffFactor = rolloff;
      p.positionX.setValueAtTime(x, playBaseTime);
      p.positionY.setValueAtTime(y, playBaseTime);
      p.positionZ.setValueAtTime(z, playBaseTime);
      p.connect(binSum);
      return p;
    };

    // Use lightweight equalpower for stereo bed/reverb panners, reserving HRTF for foreground 3D orbiting objects (arp & fx)
    const routeStereoHRTF = (srcNode, posL, posR, gainMul = 1.0) => {
      const g = ctx.createGain();
      g.gain.value = gainMul;
      const sp = ctx.createChannelSplitter(2);
      const pL = mkHrtfNode(...posL, 0.72, "equalpower");
      const pR = mkHrtfNode(...posR, 0.72, "equalpower");
      srcNode.connect(g);
      g.connect(sp);
      sp.connect(pL, 0);
      sp.connect(pR, 1);
      return [pL, pR];
    };

    stems.bass.out.connect(binSum);
    panners.drums = routeStereoHRTF(stems.drums.out, [stems.drums.pos.x - 0.9, 0.0, stems.drums.pos.z], [stems.drums.pos.x + 0.9, 0.0, stems.drums.pos.z], 1.0);
    panners.lead = routeStereoHRTF(stems.lead.out, [stems.lead.pos.x - 0.65, 0.25, stems.lead.pos.z], [stems.lead.pos.x + 0.65, 0.25, stems.lead.pos.z], 1.0);
    panners.vocal = routeStereoHRTF(stems.vocal.out, [stems.vocal.pos.x - 0.45, 0.3, stems.vocal.pos.z], [stems.vocal.pos.x + 0.45, 0.3, stems.vocal.pos.z], 1.08);
    panners.sample = routeStereoHRTF(stems.sample.out, [stems.sample.pos.x - 0.9, 0.15, stems.sample.pos.z], [stems.sample.pos.x + 0.9, 0.15, stems.sample.pos.z], 1.0);
    panners.keys = routeStereoHRTF(stems.keys.out, [stems.keys.pos.x - 0.85, 0.3, stems.keys.pos.z], [stems.keys.pos.x + 0.85, 0.3, stems.keys.pos.z], 1.1);
    panners.guitar = routeStereoHRTF(stems.guitar.out, [stems.guitar.pos.x - 0.85, 0.3, stems.guitar.pos.z], [stems.guitar.pos.x + 0.85, 0.3, stems.guitar.pos.z], 1.1);
    panners.pads = routeStereoHRTF(stems.pads.out, [stems.pads.pos.x - 2.6, 1.2, stems.pads.pos.z], [stems.pads.pos.x + 2.6, 1.2, stems.pads.pos.z], 1.28);

    for (const objId of ["arp", "fx"]) {
      const s = stems[objId];
      const boost = ctx.createGain();
      boost.gain.value = objId === "arp" ? 1.35 : 1.15;
      const p = mkHrtfNode(s.pos.x, s.pos.y, s.pos.z, 0.78);
      s.out.connect(boost);
      boost.connect(p);
      panners[objId] = p;
    }

    routeStereoHRTF(revPlate.ret, [-0.9, 0.2, -0.8], [0.9, 0.2, -0.8], 0.9);
    routeStereoHRTF(revRoom.ret, [-2.6, 0.4, 0.4], [2.6, 0.4, 0.4], 1.1);
    routeStereoHRTF(hallDuck, [-3.0, 1.5, 2.6], [3.0, 1.5, 2.6], 1.32);

    scheduleModernArp(ctx, stems.arp.rawIn, song.arp, startOffset, playBaseTime, stopList, stems.arp.orbit ? panners.arp : null);
    scheduleTransitions(ctx, stems.fx.rawIn, song.fx, startOffset, playBaseTime, stopList);
    attach2ChMaster(binSum);
  } else {
    const is71 = layout === "7.1";
    const numOut = is71 ? 8 : 6;
    const merger = ctx.createChannelMerger(numOut);

    const routeStereoToBus = (srcNode, leftIdx, rightIdx, gainVal = 1.0) => {
      const g = ctx.createGain();
      g.gain.value = gainVal;
      const sp = ctx.createChannelSplitter(2);
      srcNode.connect(g);
      g.connect(sp);
      sp.connect(merger, 0, leftIdx);
      sp.connect(merger, 1, rightIdx);
    };
    const routeMonoToCh = (srcNode, chIdx, gainVal = 1.0) => {
      const g = ctx.createGain();
      g.gain.value = gainVal;
      srcNode.connect(g);
      g.connect(merger, 0, chIdx);
    };

    const SL = is71 ? 6 : 4;
    const SR_CH = is71 ? 7 : 5;
    const BL = 4;
    const BR = 5;

    routeStereoToBus(stems.drums.out, 0, 1, 0.95);
    routeMonoToCh(stems.drums.out, 2, 0.48);
    routeStereoToBus(stems.lead.out, 0, 1, 0.48);
    routeMonoToCh(stems.lead.out, 2, 0.85);
    routeStereoToBus(stems.vocal.out, 0, 1, 0.35);
    routeMonoToCh(stems.vocal.out, 2, 0.92);
    routeStereoToBus(stems.sample.out, 0, 1, 0.9);
    routeStereoToBus(stems.keys.out, 0, 1, 0.9);
    routeStereoToBus(stems.guitar.out, 0, 1, 0.9);
    routeStereoToBus(revPlate.ret, 0, 1, 0.75);

    routeStereoToBus(stems.keys.out, SL, SR_CH, 0.48);
    routeStereoToBus(stems.guitar.out, SL, SR_CH, 0.48);
    routeStereoToBus(stems.arp.out, SL, SR_CH, 1.55);
    routeStereoToBus(stems.arp.out, 0, 1, 0.42);
    routeStereoToBus(revRoom.ret, SL, SR_CH, 1.45);

    routeStereoToBus(stems.pads.out, BL, BR, 1.55);
    routeStereoToBus(stems.pads.out, 0, 1, 0.35);
    routeStereoToBus(stems.fx.out, BL, BR, 1.35);
    routeStereoToBus(stems.fx.out, 0, 1, 0.38);
    routeStereoToBus(hallDuck, BL, BR, 1.7);
    if (is71) {
      routeStereoToBus(stems.pads.out, SL, SR_CH, 0.9);
      routeStereoToBus(hallDuck, SL, SR_CH, 1.0);
      routeStereoToBus(stems.arp.out, BL, BR, 0.95);
    }

    const lfeSum = ctx.createGain();
    stems.bass.out.connect(lfeSum);
    stems.drums.out.connect(lfeSum);
    stems.fx.out.connect(lfeSum);
    const lfeLp1 = ctx.createBiquadFilter(); lfeLp1.type = "lowpass"; lfeLp1.frequency.value = 120; lfeLp1.Q.value = 0.707;
    const lfeLp2 = ctx.createBiquadFilter(); lfeLp2.type = "lowpass"; lfeLp2.frequency.value = 120; lfeLp2.Q.value = 0.707;
    const lfeGain = ctx.createGain(); lfeGain.gain.value = 0.85;
    lfeSum.connect(lfeLp1); lfeLp1.connect(lfeLp2); lfeLp2.connect(lfeGain);
    lfeGain.connect(merger, 0, 3);

    routeMonoToCh(stems.bass.out, 0, 0.48);
    routeMonoToCh(stems.bass.out, 1, 0.48);
    routeMonoToCh(stems.bass.out, 2, 0.55);

    scheduleModernArp(ctx, stems.arp.rawIn, song.arp, startOffset, playBaseTime, stopList, null);
    scheduleTransitions(ctx, stems.fx.rawIn, song.fx, startOffset, playBaseTime, stopList);

    if (isOffline) {
      const chSplit = ctx.createChannelSplitter(numOut);
      const chMerge = ctx.createChannelMerger(numOut);
      merger.connect(chSplit);
      for (let c = 0; c < numOut; c++) {
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.Q.value = 0.85;
        scheduleAutomationLane(lp.frequency, auto.filterCutoff, 19500, 140, 19500, startOffset, playBaseTime, true);
        chSplit.connect(lp, c);
        lp.connect(chMerge, 0, c);
      }
      masterTrim = ctx.createGain();
      masterTrim.gain.value = 1.25 * masterGainVal;
      const sat = ctx.createWaveShaper();
      sat.curve = makeWarmSatCurve(1.15, 0.05);
      chMerge.connect(sat);
      sat.connect(masterTrim);
      masterTrim.connect(ctx.destination);
    } else {
      const spkAngles = is71
        ? [
            [-1.2, 0, -1.6], [1.2, 0, -1.6], [0, 0, -1.8], [0, -0.4, -1.5],
            [-1.3, 0.2, 1.8], [1.3, 0.2, 1.8], [-1.9, 0.1, 0.0], [1.9, 0.1, 0.0],
          ]
        : [
            [-1.2, 0, -1.6], [1.2, 0, -1.6], [0, 0, -1.8], [0, -0.4, -1.5],
            [-1.7, 0.2, 1.2], [1.7, 0.2, 1.2],
          ];
      const spkSplit = ctx.createChannelSplitter(numOut);
      const virtSum = ctx.createGain();
      merger.connect(spkSplit);
      for (let i = 0; i < numOut; i++) {
        if (i === 3) {
          spkSplit.connect(virtSum, 3);
        } else {
          const [sx, sy, sz] = spkAngles[i];
          const vp = ctx.createPanner();
          vp.panningModel = "HRTF";
          vp.positionX.value = sx; vp.positionY.value = sy; vp.positionZ.value = sz;
          spkSplit.connect(vp, i);
          vp.connect(virtSum);
        }
      }
      attach2ChMaster(virtSum);
    }
  }

  // Zero-glitch live setters
  const applyLiveOverrides = (overrides, curBuses = buses) => {
    const now = ctx.currentTime;
    const anyS = Object.values(overrides).some((s) => s?.solo);
    for (const sm of STEMS_META) {
      const st = stems[sm.id];
      const ov = overrides[sm.id] || {};
      const muted = Boolean(ov.muted || (anyS && !ov.solo));
      const bGain = Math.max(0, Math.min(1.8, curBuses?.[sm.bus] ?? 1.0));
      const gainVal = muted ? 0 : (ov.gain ?? defaultStemGain(sm.id)) * bGain;
      st.stripGain.gain.setTargetAtTime(gainVal, now, 0.015);
      if (st.parWetGain) {
        st.parWetGain.gain.setTargetAtTime(Math.max(0, Math.min(1, curBuses?.parallelDrumComp ?? 0.3)) * 0.65, now, 0.02);
      }
      if (ov.eqBands && st.fxChain) {
        st.fxChain.applyLiveEq(ov.eqBands);
      }
      if (st.reverbBus !== "none") {
        const baseWet = sm.id === "vocal" ? (ov.wet ?? vocalFx?.reverbThrow ?? st.defaultWet) : (ov.wet ?? st.defaultWet);
        st.sendGain.gain.setTargetAtTime(muted ? 0 : baseWet, now, 0.02);
      }

      const defSp = meta.spatialMap[sm.id] || { x: 0, y: 0, z: -1 };
      const x = ov.x ?? defSp.x;
      const y = ov.y ?? defSp.y;
      const z = ov.z ?? defSp.z;
      st.pos = { x, y, z };
      const panNode = panners[sm.id];
      if (panNode) {
        if (Array.isArray(panNode)) {
          const halfSpread = sm.id === "pads" ? 2.4 : sm.id === "drums" ? 0.9 : sm.id === "lead" ? 0.65 : sm.id === "vocal" ? 0.45 : 0.85;
          panNode[0].positionX.setTargetAtTime(x - halfSpread, now, 0.025);
          panNode[0].positionY.setTargetAtTime(y, now, 0.025);
          panNode[0].positionZ.setTargetAtTime(z, now, 0.025);
          panNode[1].positionX.setTargetAtTime(x + halfSpread, now, 0.025);
          panNode[1].positionY.setTargetAtTime(y, now, 0.025);
          panNode[1].positionZ.setTargetAtTime(z, now, 0.025);
        } else if ("pan" in panNode) {
          const pv = sm.id === "bass" ? 0 : Math.max(-0.95, Math.min(0.95, x / 2.2));
          panNode.pan.setTargetAtTime(pv, now, 0.02);
        } else if ("positionX" in panNode && !(sm.id === "arp" && st.orbit)) {
          panNode.positionX.setTargetAtTime(x, now, 0.025);
          panNode.positionY.setTargetAtTime(y, now, 0.025);
          panNode.positionZ.setTargetAtTime(z, now, 0.025);
        }
      }
    }
  };

  const applyLiveGlobals = (g) => {
    const now = ctx.currentTime;
    if (masterTrim && typeof g.masterGainVal === "number") {
      const presetTrim = mPreset.id === "club" ? 1.08 : mPreset.id === "atmos" ? 0.72 : mPreset.id === "apple" ? 0.78 : 0.84;
      masterTrim.gain.setTargetAtTime(presetTrim * g.masterGainVal, now, 0.015);
    }
    if (typeof g.reverbDepth === "number") {
      const rv = Math.max(0, Math.min(1.6, g.reverbDepth));
      revPlate.ret.gain.setTargetAtTime(rv, now, 0.02);
      revRoom.ret.gain.setTargetAtTime(rv, now, 0.02);
      revHall.ret.gain.setTargetAtTime(rv, now, 0.02);
    }
    if (widthGainNode && typeof g.stereoWidth === "number") {
      widthGainNode.gain.setTargetAtTime(g.stereoWidth * 0.96, now, 0.025);
    }
    if (mixABGain && refABGain && typeof g.referenceABActive === "boolean") {
      const useRef = Boolean(g.referenceABActive && refTrack?.buffer);
      mixABGain.gain.setTargetAtTime(useRef ? 0 : 1, now, 0.02);
      refABGain.gain.setTargetAtTime(useRef ? Math.pow(10, (refTrack?.gainMatchDb || 0) / 20) : 0, now, 0.02);
    }
  };

  return {
    analyser,
    analyserL,
    analyserR,
    masterOut: masterTrim,
    panners,
    stems,
    applyLiveOverrides,
    applyLiveGlobals,
    stop() {
      for (const s of stopList) {
        try { s.stop(); } catch {}
        try { s.disconnect(); } catch {}
      }
      for (const c of [revPlate.conv, revRoom.conv, revHall.conv]) {
        try { c.buffer = null; } catch {}
      }
    },
  };
}

/** ตัวคุม Lifecycle ของหน้า Studio Pro 2026 */
export class SpatialStudioController {
  constructor() {
    this.ctx = null;
    this.worker = null;
    this.workerReady = false;
    this.jobSeq = 0;
    this.currentSong = null;
    this.stemsBuffers = { keys: null, guitar: null, strings: null, drumsAcoustic: null };
    this.rawStems = { keysL: null, keysR: null, gtrL: null, gtrR: null, strL: null, strR: null, drmL: null, drmR: null };
    this.stemPeaks = { keys: null, guitar: null, strings: null, drumsAcoustic: null, vocal: null, sample: null };
    this.activeGraph = null;
    this.liveTriggerBus = null;
    this.playing = false;
    this.loop = true;
    this.loopRegion = null;
    this.pauseOffset = 0;
    this.playStartedAtCtx = 0;
    this.playStartOffset = 0;
    this._tmpBytes = new Float32Array(256);
    this._tmpL = new Float32Array(512);
    this._tmpR = new Float32Array(512);

    // Vocals / Mic Recording State
    this.vocalTakes = [];
    this.micRecording = false;
    this._mediaRecorder = null;
    this._micStream = null;
    this._micMonitorNode = null;
    this._micStartSongSec = 0;

    // Imported User Audio Sample
    this.userSample = null;

    // Reference Track A/B Comparison
    this.refTrack = null;
    this._compatAudio = null;
    this._compatUrl = null;
    this._stallRetried = false;

    this.settings = {
      layout: "2.0",
      bitDepth: 24,
      sidechainAmount: 0.6,
      stereoWidth: 1.15,
      reverbDepth: 0.85,
      orbitEnabled: true,
      masterGainVal: 1.0,
      acousticDrumBlend: 0.35,
      masterPreset: "spotify",
      guitarCab: "off",
      metronomeEnabled: false,
      countInBars: 1,
      referenceABActive: false,
      buses: { drums: 1.0, parallelDrumComp: 0.30, music: 1.0, vocal: 1.0, bass: 1.0 },
      vocalFx: createDefaultVocalFx(),
      stemOverrides: {},
    };
  }

  ensureLiveContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!this.ctx || this.ctx.state === "closed") {
      // Use native hardware sample rate for live playback so Windows virtual drivers (e.g. FxSound / BT / 44.1 kHz) never stall.
      // OfflineAudioContext exports still render at exact 48,000 Hz / 24-bit.
      this.ctx = new AudioCtx({ latencyHint: "interactive" });
      this.liveTriggerBus = this.ctx.createGain();
      this.liveTriggerBus.gain.value = 0.85;
      this.liveTriggerBus.connect(this.ctx.destination);
    } else if (!this.liveTriggerBus) {
      this.liveTriggerBus = this.ctx.createGain();
      this.liveTriggerBus.gain.value = 0.85;
      this.liveTriggerBus.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  async unlockAudio() {
    const ctx = this.ensureLiveContext();
    if (ctx.state === "running") return true;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    } catch {
      // Ignore resume error; state check below reports actual status
    }
    return ctx.state === "running";
  }

  ensureStemBuffers() {
    if (!this.ctx) return;
    this.stemsBuffers = {
      keys: makeBufferFromLR(this.ctx, this.rawStems.keysL, this.rawStems.keysR),
      guitar: makeBufferFromLR(this.ctx, this.rawStems.gtrL, this.rawStems.gtrR),
      strings: makeBufferFromLR(this.ctx, this.rawStems.strL, this.rawStems.strR),
      drumsAcoustic: makeBufferFromLR(this.ctx, this.rawStems.drmL, this.rawStems.drmR),
    };
  }

  async checkClockAdvancing(ms = 180) {
    if (!this.ctx || this.ctx.state !== "running") return { advancing: false, delta: 0 };
    const t0 = this.ctx.currentTime;
    await new Promise((r) => setTimeout(r, ms));
    const delta = +(this.ctx.currentTime - t0).toFixed(3);
    return { advancing: delta > 0.015, delta };
  }

  async resetAudioContext() {
    const wasPlaying = this.playing;
    const atSec = wasPlaying ? this.getCurrentTime() : this.pauseOffset;
    if (this.activeGraph) {
      this.activeGraph.stop();
      this.activeGraph = null;
    }
    this.playing = false;
    if (this.ctx) {
      try { await this.ctx.close(); } catch {}
    }
    this.ctx = null;
    this.liveTriggerBus = null;
    this.stemsBuffers = { keys: null, guitar: null, strings: null, drumsAcoustic: null };
    this.ensureLiveContext();
    const ok = await this.unlockAudio();
    this.ensureStemBuffers();
    if (wasPlaying && ok) {
      await this.play(atSec);
    }
    return ok;
  }

  stopCompatAudio() {
    if (this._compatAudio) {
      try { this._compatAudio.pause(); } catch {}
      this._compatAudio = null;
    }
    if (this._compatUrl) {
      try { URL.revokeObjectURL(this._compatUrl); } catch {}
      this._compatUrl = null;
    }
  }

  async renderAndPlayHtmlAudio(maxSeconds = 30) {
    this.stopCompatAudio();
    const r = await this.renderExportWav({ layout: "2.0", bitDepth: 16, maxSeconds });
    const url = URL.createObjectURL(r.blob);
    const el = new Audio(url);
    el.volume = Math.max(0, Math.min(1, this.settings.masterGainVal ?? 1));
    el.loop = this.loop;
    this._compatAudio = el;
    this._compatUrl = url;
    await el.play();
    return { ok: true, durationSec: maxSeconds };
  }

  async playTestTone() {
    const ok = await this.unlockAudio();
    let webAudioAdvancing = false;
    let delta = 0;

    if (this.ctx && this.liveTriggerBus) {
      const now = this.ctx.currentTime + 0.02;
      const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 warm chime
      notes.forEach((hz, idx) => {
        const t = now + idx * 0.09;
        const osc = this.ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(hz, t);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.32, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
        osc.connect(g);
        g.connect(this.liveTriggerBus);
        osc.start(t);
        osc.stop(t + 0.58);
      });
      const clk = await this.checkClockAdvancing(220);
      webAudioAdvancing = clk.advancing;
      delta = clk.delta;
    }

    // Dual-path HTML5 <audio> PCM WAV chime so user hears audio even if Web Audio thread is stalled
    let htmlAudioOk = false;
    try {
      const sr = 48000;
      const len = Math.floor(sr * 0.45);
      const L = new Float32Array(len);
      const R = new Float32Array(len);
      const freqs = [523.25, 659.25, 783.99];
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        let s = 0;
        for (let k = 0; k < freqs.length; k++) {
          const dt = t - k * 0.06;
          if (dt >= 0) {
            const env = Math.min(1, dt / 0.01) * Math.exp(-dt * 7);
            s += 0.16 * env * Math.sin(2 * Math.PI * freqs[k] * dt);
          }
        }
        L[i] = s;
        R[i] = s;
      }
      const wav = encodeWaveExtensible([L, R], sr, { bitDepth: 16, layout: "2.0" });
      const blob = new Blob([wav], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      const aud = new Audio(url);
      aud.volume = 0.7;
      aud.addEventListener("ended", () => URL.revokeObjectURL(url), { once: true });
      await aud.play();
      htmlAudioOk = true;
    } catch {
      htmlAudioOk = false;
    }

    return {
      ok: Boolean(ok || htmlAudioOk),
      webAudioAdvancing,
      htmlAudioOk,
      delta,
      state: this.ctx?.state || "none",
      sampleRate: this.ctx?.sampleRate || 0,
    };
  }

  async init(onProgress = () => {}) {
    if (this.workerReady) return;
    // Strictly lazy AudioContext: NEVER instantiate AudioContext before a user gesture!
    return new Promise((resolve, reject) => {
      const workerUrl = new URL("./audio/stem-worker.js", import.meta.url);
      const sf3Url = new URL("./assets/MuseScore_General.sf3", import.meta.url).href;
      this.worker = new Worker(workerUrl, { type: "module" });
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === "progress") {
          onProgress({ pct: m.pct, text: `กำลังโหลดคลังเสียงจริง (MuseScore_General.sf3 @ 48 kHz)... ${(m.bytes / 1048576).toFixed(1)} MB` });
        } else if (m.type === "ready") {
          this.workerReady = true;
          onProgress({ pct: 100, text: "พร้อมใช้งาน 2026 Hybrid Spatial Engine (48 kHz · 4 SF3 Stems)" });
          resolve();
        } else if (m.type === "error" && !m.jobId) {
          reject(new Error(m.message));
        }
      };
      this.worker.postMessage({ type: "init", sf3Url });
    });
  }

  async ensureReadyCtx() {
    return this.unlockAudio();
  }

  async loadSong(song, onStatus = () => {}, { preserveOverrides = false } = {}) {
    const wasPlaying = this.playing;
    const resumeAt = this.playing ? this.getCurrentTime() : (preserveOverrides ? this.pauseOffset : 0);
    const prevSong = this.currentSong;
    this.currentSong = song;

    if (!preserveOverrides) {
      this.settings.sidechainAmount = song.meta.sidechainDefault ?? 0.6;
      this.settings.stemOverrides = {};
      this.loopRegion = null;
    }

    if (!this.workerReady) {
      // Allow Instant DSP playback to keep running smoothly while SF3 downloads!
      if (!wasPlaying) this.pauseOffset = resumeAt;
      else if (prevSong && prevSong !== song) await this.play(0);
      return;
    }

    // Only interrupt playback if switching songs intentionally without preserveOverrides
    const hotSwapOnSameSong = wasPlaying && (preserveOverrides || prevSong === song);
    if (!hotSwapOnSameSong) {
      this.stop();
      this.pauseOffset = resumeAt;
    }

    onStatus("กำลังเรนเดอร์ 4 สเต็มจริง (Keys / Guitar / Strings / Acoustic Kit) @ 48 kHz...");
    const jobId = ++this.jobSeq;
    const res = await new Promise((resolve, reject) => {
      const handler = (e) => {
        const m = e.data;
        if (m.jobId !== jobId) return;
        if (m.type === "stems") {
          this.worker.removeEventListener("message", handler);
          resolve(m);
        } else if (m.type === "error") {
          this.worker.removeEventListener("message", handler);
          reject(new Error(m.message));
        }
      };
      this.worker.addEventListener("message", handler);
      this.worker.postMessage({
        type: "renderStems",
        jobId,
        keysMidiBytes: song.keysMidiBytes,
        guitarMidiBytes: song.guitarMidiBytes,
        stringsMidiBytes: song.stringsMidiBytes,
        drumsMidiBytes: song.drumsMidiBytes,
        durationSec: song.meta.durationSec,
      });
    });

    this.rawStems = {
      keysL: new Float32Array(res.keysL),
      keysR: new Float32Array(res.keysR),
      gtrL: new Float32Array(res.gtrL),
      gtrR: new Float32Array(res.gtrR),
      strL: new Float32Array(res.strL),
      strR: new Float32Array(res.strR),
      drmL: new Float32Array(res.drmL || 0),
      drmR: new Float32Array(res.drmR || 0),
    };
    this.stemPeaks = {
      ...this.stemPeaks,
      keys: new Float32Array(res.peaks.keys),
      guitar: new Float32Array(res.peaks.guitar),
      strings: new Float32Array(res.peaks.strings),
      drumsAcoustic: new Float32Array(res.peaks.drumsAcoustic || 0),
    };
    if (this.ctx) this.ensureStemBuffers();
    onStatus("พร้อมเล่น (48 kHz · 4 Real SF3 Stems + 3D Spatial + FX Rack)");
    if (this.playing) await this.play(this.getCurrentTime());
    else if (wasPlaying && preserveOverrides) await this.play(resumeAt);
  }

  async hotReloadEvents() {
    if (!this.playing) return;
    await this.play(this.getCurrentTime());
  }

  async play(atSeconds = null) {
    this.stopCompatAudio();
    this.ensureLiveContext();
    const unlocked = await this.unlockAudio();
    if (!this.currentSong || !this.ctx) return false;
    if (!this.stemsBuffers.keys && this.rawStems.keysL) this.ensureStemBuffers();
    if (this.activeGraph) {
      this.activeGraph.stop();
      this.activeGraph = null;
    }
    const dur = this.currentSong.meta.durationSec;
    const offset = atSeconds !== null ? Math.max(0, Math.min(dur - 0.1, atSeconds)) : this.pauseOffset >= dur - 0.2 ? 0 : this.pauseOffset;
    const baseTime = this.ctx.currentTime + 0.035;
    this.activeGraph = buildSpatialGraph(this.ctx, this.currentSong, this.stemsBuffers, {
      ...this.settings,
      vocalTakes: this.vocalTakes,
      userSample: this.userSample,
      refTrack: this.refTrack,
      isOffline: false,
      startOffset: offset,
      playBaseTime: baseTime,
    });
    this.playStartOffset = offset;
    this.playStartedAtCtx = baseTime;
    this.pauseOffset = offset;
    this.playing = true;

    // Auto-recover if real-time audio thread stalled (e.g. Brave + FxSound sandbox quirk)
    if (unlocked && !this._stallRetried) {
      const checkCtx = this.ctx;
      const t0 = checkCtx.currentTime;
      setTimeout(async () => {
        if (!this.playing || this.ctx !== checkCtx) return;
        if (checkCtx.currentTime <= t0 + 0.005) {
          this._stallRetried = true;
          try {
            await this.resetAudioContext();
          } finally {
            setTimeout(() => { this._stallRetried = false; }, 1500);
          }
        }
      }, 350);
    }
    return unlocked;
  }

  pause() {
    this.stopCompatAudio();
    if (!this.playing) return;
    this.pauseOffset = this.getCurrentTime();
    if (this.activeGraph) {
      this.activeGraph.stop();
      this.activeGraph = null;
    }
    this.playing = false;
  }

  stop() {
    this.stopCompatAudio();
    if (this.activeGraph) {
      this.activeGraph.stop();
      this.activeGraph = null;
    }
    this.playing = false;
    this.pauseOffset = this.loopRegion ? this.loopRegion.startSec : 0;
  }

  async seek(seconds) {
    const dur = this.currentSong?.meta.durationSec || 0;
    const clamped = Math.max(0, Math.min(dur - 0.1, Number(seconds) || 0));
    this.pauseOffset = clamped;
    if (this.playing) await this.play(clamped);
  }

  setLoopRegion(region) {
    this.loopRegion = region || null;
  }

  async updateSetting(key, val) {
    this.settings[key] = val;
    if (this.playing && this.activeGraph) {
      if (key === "masterGainVal" || key === "reverbDepth" || key === "stereoWidth" || key === "referenceABActive") {
        this.activeGraph.applyLiveGlobals({ [key]: val });
        return;
      }
      if (key === "buses") {
        this.activeGraph.applyLiveOverrides(this.settings.stemOverrides, this.settings.buses);
        return;
      }
      await this.play(this.getCurrentTime());
    }
  }

  updateBus(busKey, val) {
    this.settings.buses = { ...this.settings.buses, [busKey]: val };
    if (this.playing && this.activeGraph) {
      this.activeGraph.applyLiveOverrides(this.settings.stemOverrides, this.settings.buses);
    }
  }

  /** Zero-Glitch live stem parameter updates (Mute/Solo/Gain/EQ/Wet/3D X-Y-Z) or hot-rebuild for FX rack topology */
  updateStemOverride(stemId, patch, { requiresRebuild = false } = {}) {
    const prev = this.settings.stemOverrides[stemId] || {};
    const next = { ...prev, ...patch };
    // Keep legacy eqLow/eqMid/eqHigh synced into 5-band eqBands if caller updated legacy keys
    if ("eqLow" in patch || "eqMid" in patch || "eqHigh" in patch) {
      const bands = (next.eqBands || createDefaultEqBands()).map((b) => ({ ...b }));
      if ("eqLow" in patch) bands[1].gain = patch.eqLow;
      if ("eqMid" in patch) bands[2].gain = patch.eqMid;
      if ("eqHigh" in patch) bands[4].gain = patch.eqHigh;
      next.eqBands = bands;
    }
    this.settings.stemOverrides[stemId] = next;
    if (this.playing && this.activeGraph) {
      if (requiresRebuild) {
        this.play(this.getCurrentTime());
      } else {
        this.activeGraph.applyLiveOverrides(this.settings.stemOverrides, this.settings.buses);
      }
    }
  }

  getStemEqBands(stemId) {
    const ov = this.settings.stemOverrides[stemId];
    if (ov?.eqBands && ov.eqBands.length === 5) return ov.eqBands;
    const def = createDefaultEqBands();
    if (ov) {
      if (typeof ov.eqLow === "number") def[1].gain = ov.eqLow;
      if (typeof ov.eqMid === "number") def[2].gain = ov.eqMid;
      if (typeof ov.eqHigh === "number") def[4].gain = ov.eqHigh;
    }
    return def;
  }

  getStemFxRack(stemId) {
    const ov = this.settings.stemOverrides[stemId];
    if (ov?.fxRack && ov.fxRack.length) return ov.fxRack;
    return createDefaultFxRack();
  }

  getStemGainReductionDb(stemId) {
    if (!this.playing || !this.activeGraph?.stems?.[stemId]?.fxChain) return 0;
    return this.activeGraph.stems[stemId].fxChain.getGainReductionDb();
  }

  /* ================= VOCAL / MIC RECORDING + COMPING + AUTO-TUNE + HUM-TO-MELODY ================= */
  async runCountIn(bars = 1, onTick = () => {}) {
    if (!bars || bars <= 0 || !this.ctx || !this.currentSong) return;
    await this.ensureReadyCtx();
    const spBeat = 60 / Math.max(50, this.currentSong.meta.bpm || 120);
    const bpb = this.currentSong.meta.beatsPerBar || 4;
    const totalBeats = bars * bpb;
    const now = this.ctx.currentTime + 0.04;
    for (let i = 0; i < totalBeats; i++) {
      scheduleMetronomeClick(this.ctx, this.liveTriggerBus, now + i * spBeat, i % bpb === 0);
      setTimeout(() => onTick(totalBeats - i), Math.round(i * spBeat * 1000));
    }
    await new Promise((r) => setTimeout(r, Math.round(totalBeats * spBeat * 1000) + 40));
  }

  async startMicRecording({ monitor = false, countInBars = this.settings.countInBars, onCountIn = () => {}, onComplete = () => {} } = {}) {
    if (this.micRecording) return;
    await this.ensureReadyCtx();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("เบราว์เซอร์ไม่รองรับการอัดไมโครโฟน (ใช้ปุ่ม Demo Vocal Take เพื่อทดสอบ Vocal FX แทนได้)");
    }

    this._micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });

    if (monitor) {
      const src = this.ctx.createMediaStreamSource(this._micStream);
      const monGain = this.ctx.createGain();
      monGain.gain.value = 0.65;
      src.connect(monGain);
      monGain.connect(this.ctx.destination);
      this._micMonitorNode = { src, monGain };
    }

    if (countInBars > 0) {
      await this.runCountIn(countInBars, onCountIn);
    }

    this._micStartSongSec = this.getCurrentTime();
    const chunks = [];
    this._mediaRecorder = new MediaRecorder(this._micStream);
    this._mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    this._mediaRecorder.onstop = async () => {
      try {
        const blob = new Blob(chunks, { type: this._mediaRecorder?.mimeType || "audio/webm" });
        const arr = await blob.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(arr);
        const mono = decoded.getChannelData(0).slice();
        const take = this._addVocalTakeFromPcm(mono, decoded.sampleRate, this._micStartSongSec, `Mic Take ${this.vocalTakes.length + 1}`);
        onComplete(take);
      } catch (err) {
        console.error("Mic decode failed:", err);
        onComplete(null, err);
      } finally {
        this._cleanupMic();
      }
    };

    this.micRecording = true;
    this._mediaRecorder.start(100);
    if (!this.playing) await this.play(this._micStartSongSec);
  }

  stopMicRecording() {
    if (!this.micRecording) return;
    this.micRecording = false;
    if (this._mediaRecorder && this._mediaRecorder.state !== "inactive") {
      this._mediaRecorder.stop();
    } else {
      this._cleanupMic();
    }
  }

  _cleanupMic() {
    if (this._micMonitorNode) {
      try { this._micMonitorNode.src.disconnect(); this._micMonitorNode.monGain.disconnect(); } catch {}
      this._micMonitorNode = null;
    }
    if (this._micStream) {
      for (const t of this._micStream.getTracks()) t.stop();
      this._micStream = null;
    }
    this._mediaRecorder = null;
    this.micRecording = false;
  }

  _addVocalTakeFromPcm(monoData, sampleRate, startSec, name) {
    // Deactivate previous takes on overlapping comping lane by default so latest take is active
    for (const t of this.vocalTakes) t.active = false;
    const take = {
      id: `take-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      name,
      startSec: Math.max(0, startSec),
      rawData: monoData,
      correctedData: null,
      harmonyData: null,
      sampleRate: sampleRate || SR,
      durationSec: monoData.length / (sampleRate || SR),
      peaks: computeAudioPeaks(monoData, null, 240),
      active: true,
      muted: false,
    };
    this.vocalTakes.push(take);
    this.reprocessVocalAutoTune();
    this._rebuildVocalTimelinePeaks();
    return take;
  }

  /** Synthesize a clean slightly-detuned demo vocal phrase (for testing Auto-Tune, Harmony, Comping & Hum-to-Melody without hardware mic) */
  generateDemoVocalTake() {
    if (!this.currentSong) return null;
    const m = this.currentSong.meta;
    const chSec = m.sections.find((s) => (s.id || "").includes("chorus")) || m.sections[0];
    const startSec = chSec ? chSec.startSec : 0;
    const spBeat = 60 / m.bpm;
    const durSec = Math.min(8.0, spBeat * (m.beatsPerBar || 4) * 2);
    const n = Math.floor(durSec * SR);
    const pcm = new Float32Array(n);

    // Pick 6 melodic phrases from current song lead or diatonic scale, intentionally detuned ±22 cents so Auto-Tune can visibly & audibly lock them!
    const root = m.keyRoot || 0;
    const degs = m.scale === "minor" ? [0, 3, 5, 7, 10, 7, 5, 3] : [0, 2, 4, 7, 9, 7, 4, 2];
    const noteCount = 8;
    const noteLen = Math.floor(n / noteCount);
    let phase = 0;
    for (let k = 0; k < noteCount; k++) {
      const midi = 60 + root + degs[k % degs.length];
      const detuneSemis = (k % 2 === 0 ? 0.24 : -0.22); // intentional human pitch drift
      const baseHz = midiToFreq(midi + detuneSemis);
      for (let i = 0; i < noteLen; i++) {
        const idx = k * noteLen + i;
        if (idx >= n) break;
        const frac = i / noteLen;
        const env = Math.min(1, frac * 14) * Math.min(1, (1 - frac) * 10);
        const vib = 1 + Math.sin((2 * Math.PI * 5.2 * i) / SR) * 0.004;
        phase += (2 * Math.PI * baseHz * vib) / SR;
        // Rich vocal-like harmonic spectrum (fundamental + 2nd + 3rd formants)
        const s = (Math.sin(phase) * 0.55 + Math.sin(phase * 2) * 0.28 + Math.sin(phase * 3) * 0.14 + Math.sin(phase * 4) * 0.06) * env * 0.55;
        pcm[idx] = s;
      }
    }
    const take = this._addVocalTakeFromPcm(pcm, SR, startSec, `Demo Vocal Take ${this.vocalTakes.length + 1}`);
    this.hotReloadEvents();
    return take;
  }

  reprocessVocalAutoTune() {
    if (!this.currentSong) return;
    const { keyRoot, scale } = this.currentSong.meta;
    const vfx = this.settings.vocalFx;
    const harmSteps = vfx.harmonyMode === "thirdUp" ? 2 : vfx.harmonyMode === "fifthUp" ? 4 : vfx.harmonyMode === "octaveDown" ? -7 : 0;

    for (const take of this.vocalTakes) {
      take.correctedData = correctVocalPitchBuffer(take.rawData, take.sampleRate, keyRoot, scale, {
        strength: vfx.autoTuneStrength ?? 0.8,
        retuneSpeed: vfx.retuneSpeed ?? 0.75,
        harmonyScaleSteps: 0,
      });
      take.harmonyData = harmSteps !== 0
        ? correctVocalPitchBuffer(take.rawData, take.sampleRate, keyRoot, scale, {
            strength: 1.0,
            retuneSpeed: 0.9,
            harmonyScaleSteps: harmSteps,
          })
        : null;
    }
  }

  setVocalTakeActive(takeId, active = true, exclusive = false) {
    for (const t of this.vocalTakes) {
      if (t.id === takeId) t.active = active;
      else if (exclusive) t.active = false;
    }
    this._rebuildVocalTimelinePeaks();
    this.hotReloadEvents();
  }

  deleteVocalTake(takeId) {
    this.vocalTakes = this.vocalTakes.filter((t) => t.id !== takeId);
    this._rebuildVocalTimelinePeaks();
    this.hotReloadEvents();
  }

  _rebuildVocalTimelinePeaks() {
    if (!this.currentSong) return;
    const dur = Math.max(1, this.currentSong.meta.durationSec);
    const out = new Float32Array(600);
    for (const t of this.vocalTakes) {
      if (!t.active || t.muted) continue;
      const b0 = Math.floor((t.startSec / dur) * 600);
      const b1 = Math.min(600, Math.ceil(((t.startSec + t.durationSec) / dur) * 600));
      const span = Math.max(1, b1 - b0);
      for (let b = Math.max(0, b0); b < b1; b++) {
        const srcIdx = Math.min(t.peaks.length - 1, Math.floor(((b - b0) / span) * t.peaks.length));
        out[b] = Math.max(out[b], t.peaks[srcIdx]);
      }
    }
    this.stemPeaks.vocal = out;
  }

  /** Hum-to-Melody: Convert vocal take into quantized MIDI notes + suggested diatonic chords */
  analyzeHumToMelody(takeId = null) {
    if (!this.currentSong) return null;
    const take = takeId ? this.vocalTakes.find((t) => t.id === takeId) : this.vocalTakes.find((t) => t.active) || this.vocalTakes[this.vocalTakes.length - 1];
    if (!take) return null;
    const m = this.currentSong.meta;
    const notes = detectPitchTimeline(take.rawData, take.sampleRate, {
      keyRoot: m.keyRoot,
      scale: m.scale,
      bpm: m.bpm,
      quantize: true,
      startSecOffset: take.startSec || 0,
    });
    const relNotes = notes.map((n) => ({ ...n, time: Math.max(0, n.time - (take.startSec || 0)) }));
    const suggestedChords = suggestChordsForMelody(relNotes, m.keyRoot, m.scale, m.secPerBar, 8);
    return { take, notes, suggestedChords };
  }

  /* ================= USER AUDIO / SAMPLE IMPORT (.WAV / .MP3) ================= */
  async importUserSample(file) {
    await this.ensureReadyCtx();
    const arr = await file.arrayBuffer();
    const decoded = await this.ctx.decodeAudioData(arr);
    const rawL = decoded.getChannelData(0).slice();
    const rawR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1).slice() : rawL.slice();
    const estBpm = estimateAudioBpm(rawL, decoded.sampleRate);
    this.userSample = {
      name: file.name || "Imported Sample",
      rawL,
      rawR,
      sampleRate: decoded.sampleRate,
      durationSec: decoded.duration,
      originalBpm: estBpm,
      semitoneShift: 0,
      startSec: 0,
      trimStart: 0,
      trimEnd: decoded.duration,
      loop: true,
      gain: 0.9,
      peaks: computeAudioPeaks(rawL, rawR, 600),
    };
    this._rebuildSampleTimelinePeaks();
    this.hotReloadEvents();
    return this.userSample;
  }

  updateUserSample(patch) {
    if (!this.userSample) return;
    this.userSample = { ...this.userSample, ...patch };
    this._rebuildSampleTimelinePeaks();
    this.hotReloadEvents();
  }

  clearUserSample() {
    this.userSample = null;
    this.stemPeaks.sample = null;
    this.hotReloadEvents();
  }

  _rebuildSampleTimelinePeaks() {
    if (!this.userSample || !this.currentSong) {
      this.stemPeaks.sample = null;
      return;
    }
    const dur = Math.max(1, this.currentSong.meta.durationSec);
    const bpmRatio = (this.currentSong.meta.bpm || 120) / Math.max(50, this.userSample.originalBpm || 120);
    const rate = Math.max(0.5, Math.min(2.0, bpmRatio * Math.pow(2, (this.userSample.semitoneShift || 0) / 12)));
    const clipDur = Math.max(0.1, ((this.userSample.trimEnd || this.userSample.durationSec) - (this.userSample.trimStart || 0)) / rate);
    const out = new Float32Array(600);
    const sp = this.userSample.peaks;
    for (let b = 0; b < 600; b++) {
      const t = (b / 600) * dur;
      if (t < (this.userSample.startSec || 0)) continue;
      const rel = t - (this.userSample.startSec || 0);
      if (!this.userSample.loop && rel > clipDur) continue;
      const frac = (rel % clipDur) / clipDur;
      out[b] = sp[Math.min(sp.length - 1, Math.floor(frac * sp.length))];
    }
    this.stemPeaks.sample = out;
  }

  /* ================= REFERENCE TRACK A/B COMPARISON ================= */
  async loadReferenceTrack(file) {
    await this.ensureReadyCtx();
    const arr = await file.arrayBuffer();
    const decoded = await this.ctx.decodeAudioData(arr);
    const chs = [decoded.getChannelData(0), decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0)];
    const st = measureMasteringStats(chs, decoded.sampleRate);
    const preset = MASTERING_PRESETS[this.settings.masterPreset] || MASTERING_PRESETS.spotify;
    const refLufs = st?.lufs ?? -14;
    const gainMatchDb = Math.max(-12, Math.min(12, +(preset.targetLufs - refLufs).toFixed(1)));
    this.refTrack = {
      name: file.name || "Reference Track",
      buffer: decoded,
      lufs: refLufs,
      gainMatchDb,
    };
    if (this.playing) await this.play(this.getCurrentTime());
    return this.refTrack;
  }

  toggleReferenceAB(force = null) {
    if (!this.refTrack?.buffer) return false;
    const next = force !== null ? Boolean(force) : !this.settings.referenceABActive;
    this.updateSetting("referenceABActive", next);
    return next;
  }

  /* ================= TRANSPORT & METERS ================= */
  getCurrentTime() {
    if (!this.playing || !this.ctx) return this.pauseOffset;
    const elapsed = Math.max(0, this.ctx.currentTime - this.playStartedAtCtx);
    const cur = this.playStartOffset + elapsed;
    const dur = this.currentSong?.meta.durationSec || 0;

    if (this.loopRegion && cur >= this.loopRegion.endSec) {
      this.play(this.loopRegion.startSec);
      return this.loopRegion.startSec;
    }
    if (dur > 0 && cur >= dur) {
      if (this.loop) {
        this.play(0);
        return 0;
      }
      this.stop();
      return 0;
    }
    return cur;
  }

  getSpectrumBytes(target) {
    if (!this.activeGraph?.analyser) {
      target.fill(0);
      return target;
    }
    this.activeGraph.analyser.getByteFrequencyData(target);
    return target;
  }

  getStemLevels() {
    const out = {};
    for (const sm of STEMS_META) {
      const m = this.activeGraph?.stems?.[sm.id]?.meter;
      if (!m || !this.playing) {
        out[sm.id] = 0;
        continue;
      }
      m.getFloatTimeDomainData(this._tmpBytes);
      let sq = 0;
      for (let i = 0; i < this._tmpBytes.length; i++) sq += this._tmpBytes[i] * this._tmpBytes[i];
      out[sm.id] = Math.min(1, Math.sqrt(sq / this._tmpBytes.length) * 2.6);
    }
    return out;
  }

  getMasterMeters() {
    if (!this.activeGraph?.analyserL || !this.activeGraph?.analyserR || !this.playing) {
      return { left: 0, right: 0, corr: 1 };
    }
    this.activeGraph.analyserL.getFloatTimeDomainData(this._tmpL);
    this.activeGraph.analyserR.getFloatTimeDomainData(this._tmpR);
    let sl = 0, sr = 0, slr = 0;
    for (let i = 0; i < this._tmpL.length; i++) {
      const l = this._tmpL[i];
      const r = this._tmpR[i];
      sl += l * l;
      sr += r * r;
      slr += l * r;
    }
    const left = Math.min(1, Math.sqrt(sl / this._tmpL.length) * 2.4);
    const right = Math.min(1, Math.sqrt(sr / this._tmpR.length) * 2.4);
    const denom = Math.sqrt(sl * sr);
    const corr = denom > 1e-8 ? Math.max(-1, Math.min(1, slr / denom)) : 1;
    return { left, right, corr };
  }

  /* ================= LIVE TRIGGERS ================= */
  async triggerLiveDrum(type, vel = 0.85) {
    await this.ensureReadyCtx();
    if (!this.liveTriggerBus) return;
    triggerLiveDrum(this.ctx, this.liveTriggerBus, type, vel, this.currentSong?.meta.drumStyle || "rnb2026");
  }

  async triggerLiveNote(midi, dur = 0.42, vel = 0.72) {
    await this.ensureReadyCtx();
    if (!this.liveTriggerBus) return;
    triggerLiveNote(this.ctx, this.liveTriggerBus, midi, this.currentSong?.meta.leadStyle || "glassPluck", dur, vel);
  }

  async triggerLiveChord(midis, dur = 0.95, vel = 0.55) {
    await this.ensureReadyCtx();
    if (!this.liveTriggerBus) return;
    triggerLiveChord(this.ctx, this.liveTriggerBus, midis, dur, vel);
  }

  /* ================= OFFLINE MASTERING RENDER (SHARED BY WAV / MP3 / FLAC / ZIP) ================= */
  async renderExportAudio({
    layout = this.settings.layout,
    maxSeconds = null,
    soloStemId = null,
    masterPreset = this.settings.masterPreset,
  } = {}) {
    if (!this.currentSong) throw new Error("ยังไม่มีเพลง");
    const spec = LAYOUT_SPECS[layout] || LAYOUT_SPECS.binaural;
    const dur = Math.min(this.currentSong.meta.durationSec, maxSeconds || this.currentSong.meta.durationSec);
    const totalFrames = Math.ceil(dur * SR);

    const offCtx = new OfflineAudioContext(spec.channels, totalFrames, SR);
    const offStems = {
      keys: makeBufferFromLR(offCtx, this.rawStems.keysL, this.rawStems.keysR),
      guitar: makeBufferFromLR(offCtx, this.rawStems.gtrL, this.rawStems.gtrR),
      strings: makeBufferFromLR(offCtx, this.rawStems.strL, this.rawStems.strR),
      drumsAcoustic: makeBufferFromLR(offCtx, this.rawStems.drmL, this.rawStems.drmR),
    };
    const g = buildSpatialGraph(offCtx, this.currentSong, offStems, {
      ...this.settings,
      vocalTakes: this.vocalTakes,
      userSample: this.userSample,
      layout,
      masterPreset,
      isOffline: true,
      startOffset: 0,
      playBaseTime: 0,
      soloStemId,
      metronomeEnabled: false,
      referenceABActive: false,
    });

    const renderedBuf = await offCtx.startRendering();
    g.stop();

    const chArrays = [];
    for (let c = 0; c < renderedBuf.numberOfChannels; c++) {
      chArrays.push(renderedBuf.getChannelData(c).slice());
    }

    let stats = null;
    let preset = MASTERING_PRESETS[masterPreset] || MASTERING_PRESETS.spotify;
    if (!soloStemId) {
      const mRes = applyMasteringTarget(chArrays, SR, masterPreset);
      stats = mRes.stats;
      preset = mRes.preset;
    } else {
      stats = measureMasteringStats(chArrays, SR);
      if (stats && stats.truePeakDb > -1.1) {
        const scale = Math.pow(10, (-1.1 - stats.truePeakDb) / 20);
        for (const ch of chArrays) for (let i = 0; i < ch.length; i++) ch[i] *= scale;
        stats = measureMasteringStats(chArrays, SR);
      }
    }

    return { channels: chArrays, sampleRate: SR, stats, spec, preset };
  }

  async renderExportWav({ layout = this.settings.layout, bitDepth = this.settings.bitDepth, maxSeconds = null, soloStemId = null, masterPreset = this.settings.masterPreset } = {}) {
    const r = await this.renderExportAudio({ layout, maxSeconds, soloStemId, masterPreset });
    const wavBytes = encodeWaveExtensible(r.channels, r.sampleRate, { bitDepth, layout });
    return { blob: new Blob([wavBytes], { type: "audio/wav" }), wavBytes, stats: r.stats, spec: r.spec, preset: r.preset };
  }
}
