// ระบบเสียง 2026 Hybrid Spatial Studio:
// - รวม 3 Real Acoustic Stems @ 48kHz (Keys + Guitar + Strings/Choir) + Modern DSP (Drums/808/Pads/Vocal-Formant/Arp/FX)
// - Per-stem 3-Band EQ + Per-stem Analyser + Dual L/R Master Analysers + Zero-Glitch Live AudioParam Updates
// - Solo-Stem & Master Offline Export (2.0 M/S | Binaural HRTF | 5.1 | 7.1 @ 48 kHz / 16|24|32-bit)

import {
  createStudioIR,
  makeWarmSatCurve,
  scheduleModernArp,
  scheduleModernBass,
  scheduleModernDrums,
  scheduleModernLead,
  scheduleModernPads,
  scheduleTransitions,
  triggerLiveChord,
  triggerLiveDrum,
  triggerLiveNote,
} from "./dsp-2026.js";
import { LAYOUT_SPECS, encodeWaveExtensible, measureMasteringStats } from "./wav-hires.js";

export const STEMS_META = [
  { id: "drums", label: "กลอง 2026", short: "DRUM", icon: "🥁", color: "#38bdf8", desc: "Layered Kit + TR-808 Hats" },
  { id: "bass", label: "เบส 808/Reese", short: "BASS", icon: "🔊", color: "#818cf8", desc: "Sub <130Hz Mono" },
  { id: "keys", label: "เปียโน/Rhodes จริง", short: "KEYS", icon: "🎹", color: "#10b981", desc: "SF3 48kHz Real Stem" },
  { id: "guitar", label: "กีตาร์จริง", short: "GTR", icon: "🎸", color: "#f59e0b", desc: "SF3 48kHz Real Stem" },
  { id: "pads", label: "Pads + Strings จริง", short: "PADS", icon: "🎻", color: "#c084fc", desc: "Juno + SF3 Strings/Choir" },
  { id: "lead", label: "Vocal / Lead หลัก", short: "LEAD", icon: "🎤", color: "#f43f5e", desc: "3-Formant + Vibrato" },
  { id: "arp", label: "3D Orbiting Arp", short: "ARP", icon: "✨", color: "#22d3ee", desc: "หมุนรอบหัว 360°" },
  { id: "fx", label: "Transition FX", short: "FX", icon: "🌊", color: "#fb923c", desc: "Risers / Sub-Drops" },
];

const SR = 48000;

function makeBufferFromLR(ctx, L, R) {
  if (!L || !R || !L.length) return null;
  const buf = ctx.createBuffer(2, L.length, SR);
  buf.getChannelData(0).set(L);
  buf.getChannelData(1).set(R);
  return buf;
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

function defaultStemGain(id) {
  return id === "drums" ? 1.05 : id === "bass" ? 1.0 : id === "lead" ? 1.05 : 0.92;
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
    stemOverrides = {},
    soloStemId = null,
  } = opts;

  const stopList = [];
  const meta = song.meta;

  // 1. 3 Convolution Reverb Buses (Front-to-Back Depth)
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

  // 2. Per-Stem Channel Strips (3-Band EQ + Fader + Mute/Solo + Reverb Send + Lightweight Analyser)
  const effectiveOverrides = soloStemId
    ? Object.fromEntries(STEMS_META.map((sm) => [sm.id, { ...(stemOverrides[sm.id] || {}), solo: sm.id === soloStemId, muted: sm.id !== soloStemId }]))
    : stemOverrides;
  const anySolo = Object.values(effectiveOverrides).some((s) => s?.solo);
  const stems = {};

  for (const sm of STEMS_META) {
    const id = sm.id;
    const ov = effectiveOverrides[id] || {};
    const defSp = meta.spatialMap[id] || { x: 0, y: 0, z: -1, reverb: "room", wet: 0.3 };

    const rawIn = ctx.createGain();
    const duckNode = ctx.createGain();
    if (id === "bass") applySidechain(duckNode.gain, song.kickTimes, startOffset, playBaseTime, sidechainAmount, 0.48, 0.13);
    else if (id === "pads") applySidechain(duckNode.gain, song.kickTimes, startOffset, playBaseTime, sidechainAmount, 0.60, 0.18);
    else if (id === "keys" || id === "guitar") applySidechain(duckNode.gain, song.kickTimes, startOffset, playBaseTime, sidechainAmount, 0.28, 0.14);

    // 3-Band EQ per channel
    const eqLow = ctx.createBiquadFilter();
    eqLow.type = "lowshelf"; eqLow.frequency.value = 180; eqLow.gain.value = ov.eqLow ?? 0;
    const eqMid = ctx.createBiquadFilter();
    eqMid.type = "peaking"; eqMid.frequency.value = 1200; eqMid.Q.value = 0.9; eqMid.gain.value = ov.eqMid ?? 0;
    const eqHigh = ctx.createBiquadFilter();
    eqHigh.type = "highshelf"; eqHigh.frequency.value = 6500; eqHigh.gain.value = ov.eqHigh ?? 0;

    const stripGain = ctx.createGain();
    const muted = Boolean(ov.muted || (anySolo && !ov.solo));
    const volMult = ov.gain ?? defaultStemGain(id);
    stripGain.gain.value = muted ? 0 : volMult;

    let meter = null;
    rawIn.connect(duckNode);
    duckNode.connect(eqLow);
    eqLow.connect(eqMid);
    eqMid.connect(eqHigh);
    eqHigh.connect(stripGain);

    if (!isOffline) {
      meter = ctx.createAnalyser();
      meter.fftSize = 256;
      meter.smoothingTimeConstant = 0.6;
      stripGain.connect(meter);
    }

    const wetLvl = muted ? 0 : (ov.wet ?? defSp.wet ?? 0.25);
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
      rawIn,
      out: stripGain,
      eqLow,
      eqMid,
      eqHigh,
      stripGain,
      sendGain,
      reverbBus: defSp.reverb,
      defaultWet: defSp.wet ?? 0.25,
      meter,
      pos: { x: ov.x ?? defSp.x, y: ov.y ?? defSp.y, z: ov.z ?? defSp.z },
      orbit: Boolean(defSp.orbit && orbitEnabled),
    };
  }

  // 3. Schedule Acoustic Buffers (Keys + Guitar + Strings/Choir) + Modern DSP Instruments
  const startAcousticStem = (buf, dest, hpfHz = 110, gainMul = 1.0) => {
    if (!buf) return;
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
  startAcousticStem(stemsBuffers.strings, stems.pads.rawIn, 145, 0.72); // Real SF3 Strings/Choir layered in Pads!

  scheduleModernDrums(ctx, stems.drums.rawIn, song.drums, startOffset, playBaseTime, stopList, meta.drumStyle || "rnb2026", meta.durationSec);
  scheduleModernBass(ctx, stems.bass.rawIn, song.bass, meta.bassStyle, startOffset, playBaseTime, stopList);
  scheduleModernPads(ctx, stems.pads.rawIn, song.pads, meta.padStyle, startOffset, playBaseTime, stopList);
  scheduleModernLead(ctx, stems.lead.rawIn, song.lead, meta.leadStyle, meta.bpm, startOffset, playBaseTime, stopList);

  // 4. Spatial Routing (4 โหมด: 2.0 M/S | Binaural HRTF | 5.1 | 7.1)
  const panners = {}; // maps stemId -> PannerNode[] or StereoPannerNode
  let analyser = null;
  let analyserL = null;
  let analyserR = null;
  let masterTrim = null;
  let widthGainNode = null;

  const attach2ChMaster = (stereoSource) => {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -13;
    comp.knee.value = 10;
    comp.ratio.value = 2.6;
    comp.attack.value = 0.018;
    comp.release.value = 0.14;

    const sat = ctx.createWaveShaper();
    sat.curve = makeWarmSatCurve(1.18, 0.08);
    sat.oversample = "4x";

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.4;
    limiter.knee.value = 0.5;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05;

    masterTrim = ctx.createGain();
    masterTrim.gain.value = 0.80 * masterGainVal;

    stereoSource.connect(comp);
    comp.connect(sat);
    sat.connect(limiter);
    limiter.connect(masterTrim);

    if (!isOffline) {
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

      masterTrim.connect(analyser);
      analyser.connect(sp);
      sp.connect(analyserL, 0);
      sp.connect(analyserR, 1);
      analyser.connect(ctx.destination);
    } else {
      masterTrim.connect(ctx.destination);
    }
  };

  if (layout === "2.0") {
    const mixBus = ctx.createGain();
    for (const s of Object.values(stems)) {
      const p = ctx.createStereoPanner();
      p.pan.value = s.id === "bass" || s.id === "drums" || s.id === "lead" ? 0 : Math.max(-0.95, Math.min(0.95, s.pos.x / 2.2));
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
    const mkHrtfNode = (x, y, z, rolloff = 0.72) => {
      const p = ctx.createPanner();
      p.panningModel = "HRTF";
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

    const routeStereoHRTF = (srcNode, posL, posR, gainMul = 1.0) => {
      const g = ctx.createGain();
      g.gain.value = gainMul;
      const sp = ctx.createChannelSplitter(2);
      const pL = mkHrtfNode(...posL);
      const pR = mkHrtfNode(...posR);
      srcNode.connect(g);
      g.connect(sp);
      sp.connect(pL, 0);
      sp.connect(pR, 1);
      return [pL, pR];
    };

    stems.bass.out.connect(binSum);
    panners.drums = routeStereoHRTF(stems.drums.out, [stems.drums.pos.x - 0.9, 0.0, stems.drums.pos.z], [stems.drums.pos.x + 0.9, 0.0, stems.drums.pos.z], 1.0);
    panners.lead = routeStereoHRTF(stems.lead.out, [stems.lead.pos.x - 0.65, 0.25, stems.lead.pos.z], [stems.lead.pos.x + 0.65, 0.25, stems.lead.pos.z], 1.0);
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
      masterTrim = ctx.createGain();
      masterTrim.gain.value = 1.25 * masterGainVal;
      const sat = ctx.createWaveShaper();
      sat.curve = makeWarmSatCurve(1.15, 0.05);
      merger.connect(sat);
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
  const applyLiveOverrides = (overrides) => {
    const now = ctx.currentTime;
    const anyS = Object.values(overrides).some((s) => s?.solo);
    for (const sm of STEMS_META) {
      const st = stems[sm.id];
      const ov = overrides[sm.id] || {};
      const muted = Boolean(ov.muted || (anyS && !ov.solo));
      const gainVal = muted ? 0 : (ov.gain ?? defaultStemGain(sm.id));
      st.stripGain.gain.setTargetAtTime(gainVal, now, 0.015);
      st.eqLow.gain.setTargetAtTime(ov.eqLow ?? 0, now, 0.02);
      st.eqMid.gain.setTargetAtTime(ov.eqMid ?? 0, now, 0.02);
      st.eqHigh.gain.setTargetAtTime(ov.eqHigh ?? 0, now, 0.02);
      if (st.reverbBus !== "none") {
        st.sendGain.gain.setTargetAtTime(muted ? 0 : (ov.wet ?? st.defaultWet), now, 0.02);
      }

      const defSp = meta.spatialMap[sm.id] || { x: 0, y: 0, z: -1 };
      const x = ov.x ?? defSp.x;
      const y = ov.y ?? defSp.y;
      const z = ov.z ?? defSp.z;
      st.pos = { x, y, z };
      const panNode = panners[sm.id];
      if (panNode) {
        if (Array.isArray(panNode)) {
          const halfSpread = sm.id === "pads" ? 2.4 : sm.id === "drums" ? 0.9 : sm.id === "lead" ? 0.65 : 0.85;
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
      masterTrim.gain.setTargetAtTime(0.80 * g.masterGainVal, now, 0.015);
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
    this.stemsBuffers = { keys: null, guitar: null, strings: null };
    this.rawStems = { keysL: null, keysR: null, gtrL: null, gtrR: null, strL: null, strR: null };
    this.stemPeaks = { keys: null, guitar: null, strings: null };
    this.activeGraph = null;
    this.liveTriggerBus = null;
    this.playing = false;
    this.loop = true;
    this.loopRegion = null; // { startSec, endSec, sectionId } | null
    this.pauseOffset = 0;
    this.playStartedAtCtx = 0;
    this.playStartOffset = 0;
    this._tmpBytes = new Float32Array(256);
    this._tmpL = new Float32Array(512);
    this._tmpR = new Float32Array(512);
    this.settings = {
      layout: "binaural",
      bitDepth: 24,
      sidechainAmount: 0.6,
      stereoWidth: 1.15,
      reverbDepth: 0.85,
      orbitEnabled: true,
      masterGainVal: 1.0,
      stemOverrides: {},
    };
  }

  async init(onProgress = () => {}) {
    if (this.workerReady) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx({ sampleRate: SR, latencyHint: "interactive" });
    this.liveTriggerBus = this.ctx.createGain();
    this.liveTriggerBus.gain.value = 0.82;
    this.liveTriggerBus.connect(this.ctx.destination);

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
          onProgress({ pct: 100, text: "พร้อมใช้งาน 2026 Hybrid Spatial Engine (48 kHz)" });
          resolve();
        } else if (m.type === "error" && !m.jobId) {
          reject(new Error(m.message));
        }
      };
      this.worker.postMessage({ type: "init", sf3Url });
    });
  }

  async ensureReadyCtx() {
    if (this.ctx && this.ctx.state !== "running") {
      await this.ctx.resume();
    }
  }

  async loadSong(song, onStatus = () => {}, { preserveOverrides = false } = {}) {
    const wasPlaying = this.playing;
    const resumeAt = preserveOverrides ? this.getCurrentTime() : 0;
    this.stop();
    this.currentSong = song;
    this.pauseOffset = resumeAt;
    if (!preserveOverrides) {
      this.settings.sidechainAmount = song.meta.sidechainDefault ?? 0.6;
      this.settings.stemOverrides = {};
      this.loopRegion = null;
    }

    if (!this.workerReady) return;
    onStatus("กำลังเรนเดอร์ 3 สเต็มจริง (Keys / Guitar / Strings) @ 48 kHz...");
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
    };
    this.stemPeaks = {
      keys: new Float32Array(res.peaks.keys),
      guitar: new Float32Array(res.peaks.guitar),
      strings: new Float32Array(res.peaks.strings),
    };
    this.stemsBuffers = {
      keys: makeBufferFromLR(this.ctx, this.rawStems.keysL, this.rawStems.keysR),
      guitar: makeBufferFromLR(this.ctx, this.rawStems.gtrL, this.rawStems.gtrR),
      strings: makeBufferFromLR(this.ctx, this.rawStems.strL, this.rawStems.strR),
    };
    onStatus("พร้อมเล่น (48 kHz · 3 Real SF3 Stems + 3D Spatial)");
    if (wasPlaying && preserveOverrides) await this.play(resumeAt);
  }

  /** อัปเดตข้อมูลโน้ต/กลองสด (ใช้เมื่อแก้ไขใน Piano Roll หรือ Step Sequencer) */
  async hotReloadEvents() {
    if (!this.playing) return;
    await this.play(this.getCurrentTime());
  }

  async play(atSeconds = null) {
    if (!this.currentSong || !this.ctx) return;
    await this.ensureReadyCtx();
    if (this.activeGraph) {
      this.activeGraph.stop();
      this.activeGraph = null;
    }
    const dur = this.currentSong.meta.durationSec;
    const offset = atSeconds !== null ? Math.max(0, Math.min(dur - 0.1, atSeconds)) : this.pauseOffset >= dur - 0.2 ? 0 : this.pauseOffset;
    const baseTime = this.ctx.currentTime + 0.035;
    this.activeGraph = buildSpatialGraph(this.ctx, this.currentSong, this.stemsBuffers, {
      ...this.settings,
      isOffline: false,
      startOffset: offset,
      playBaseTime: baseTime,
    });
    this.playStartOffset = offset;
    this.playStartedAtCtx = baseTime;
    this.pauseOffset = offset;
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.pauseOffset = this.getCurrentTime();
    if (this.activeGraph) {
      this.activeGraph.stop();
      this.activeGraph = null;
    }
    this.playing = false;
  }

  stop() {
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

  /** Zero-Glitch live setting updates! */
  async updateSetting(key, val) {
    this.settings[key] = val;
    if (this.playing && this.activeGraph) {
      if (key === "masterGainVal" || key === "reverbDepth" || key === "stereoWidth") {
        this.activeGraph.applyLiveGlobals({ [key]: val });
        return;
      }
      // โครงสร้างที่ต้องสร้างกราฟใหม่เท่านั้น (layout, sidechainAmount, orbitEnabled)
      await this.play(this.getCurrentTime());
    }
  }

  /** Zero-Glitch live stem parameter updates (Mute/Solo/Gain/EQ/Wet/3D X-Y-Z) */
  updateStemOverride(stemId, patch) {
    this.settings.stemOverrides[stemId] = { ...(this.settings.stemOverrides[stemId] || {}), ...patch };
    if (this.playing && this.activeGraph) {
      this.activeGraph.applyLiveOverrides(this.settings.stemOverrides);
    }
  }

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

  /** ระดับสัญญาณสดต่อแทร็ก (0..1) สำหรับ VU Meter */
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

  /** Dual L/R Master VU + Stereo Phase Correlation (-1..+1) */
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

  /** Live Interactive Triggers (Pads / Piano Roll / Smart Chords) */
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

  /** เรนเดอร์ Offline 48 kHz (2.0 / Binaural / 5.1 / 7.1 หรือ Solo Stem) + เข้ารหัส 16/24/32-bit WAVE_FORMAT_EXTENSIBLE */
  async renderExportWav({ layout = this.settings.layout, bitDepth = this.settings.bitDepth, maxSeconds = null, soloStemId = null } = {}) {
    if (!this.currentSong) throw new Error("ยังไม่มีเพลง");
    const spec = LAYOUT_SPECS[layout] || LAYOUT_SPECS.binaural;
    const dur = Math.min(this.currentSong.meta.durationSec, maxSeconds || this.currentSong.meta.durationSec);
    const totalFrames = Math.ceil(dur * SR);

    const offCtx = new OfflineAudioContext(spec.channels, totalFrames, SR);
    const offStems = {
      keys: makeBufferFromLR(offCtx, this.rawStems.keysL, this.rawStems.keysR),
      guitar: makeBufferFromLR(offCtx, this.rawStems.gtrL, this.rawStems.gtrR),
      strings: makeBufferFromLR(offCtx, this.rawStems.strL, this.rawStems.strR),
    };
    const g = buildSpatialGraph(offCtx, this.currentSong, offStems, {
      ...this.settings,
      layout,
      isOffline: true,
      startOffset: 0,
      playBaseTime: 0,
      soloStemId,
    });

    const renderedBuf = await offCtx.startRendering();
    g.stop();

    const chArrays = [];
    for (let c = 0; c < renderedBuf.numberOfChannels; c++) {
      chArrays.push(renderedBuf.getChannelData(c).slice());
    }

    let stats = measureMasteringStats(chArrays, SR);
    const targetTpDb = -1.1;
    if (stats && stats.truePeakDb > targetTpDb) {
      const scale = Math.pow(10, (targetTpDb - stats.truePeakDb) / 20);
      for (const ch of chArrays) for (let i = 0; i < ch.length; i++) ch[i] *= scale;
      stats = measureMasteringStats(chArrays, SR);
    }

    const wavBytes = encodeWaveExtensible(chArrays, SR, { bitDepth, layout });
    return { blob: new Blob([wavBytes], { type: "audio/wav" }), wavBytes, stats, spec };
  }
}
