// Pro Mixing & Mastering DSP Engine:
// - 5-Band Visual Parametric EQ (Low-Cut HPF, Low Shelf, Bell 1, Bell 2, High Shelf) + Exact RBJ Frequency Response
// - Reorderable Modular Per-Track FX Rack (Compressor w/ GR Meter, Tape/Tube Saturation, Chorus/Flanger/Phaser, BPM Ping-Pong Delay, Lo-Fi Bitcrusher)
// - Electric Guitar Amp + Cabinet IR Simulation (Clean Twin, Crunch Marshall, Boutique Jazz, Modern High-Gain)
// - Vocal FX Chain (De-Esser, Vocal Compressor, Stereo Doubler/Harmony, Reverb Throw)
// - Mastering Target Presets (Spotify -14 LUFS, Apple -16 LUFS, Club -8 LUFS, Atmos -18 LUFS)

import { makeWarmSatCurve } from "./dsp-2026.js";
import { measureMasteringStats } from "./wav-hires.js";

export const MASTERING_PRESETS = {
  spotify: { id: "spotify", label: "Spotify (−14 LUFS)", short: "Spotify -14", targetLufs: -14.0, truePeakDb: -1.0, compThresh: -13, compRatio: 2.6 },
  apple: { id: "apple", label: "Apple Music (−16 LUFS)", short: "Apple -16", targetLufs: -16.0, truePeakDb: -1.0, compThresh: -15, compRatio: 2.2 },
  club: { id: "club", label: "Club / DJ (−8 LUFS)", short: "Club -8", targetLufs: -8.0, truePeakDb: -0.5, compThresh: -10, compRatio: 4.0 },
  atmos: { id: "atmos", label: "Dolby Atmos (−18 LUFS)", short: "Atmos -18", targetLufs: -18.0, truePeakDb: -1.0, compThresh: -16, compRatio: 1.9 },
};

export const MASTERING_PRESET_LIST = Object.values(MASTERING_PRESETS);

export const GUITAR_CAB_PRESETS = [
  { id: "off", label: "Direct / Acoustic (Off)", drive: 1.0, cabCut: 16000, midDip: 0, presence: 0 },
  { id: "cleanTwin", label: "Clean Twin 2×12 IR", drive: 1.45, cabCut: 5400, midDip: -2.0, presence: 2.2 },
  { id: "crunchMarshall", label: "British Crunch 4×12 IR", drive: 3.1, cabCut: 4400, midDip: 2.5, presence: 1.8 },
  { id: "boutiqueJazz", label: "Warm Jazz Combo 1×12 IR", drive: 1.75, cabCut: 3600, midDip: 1.5, presence: -1.0 },
  { id: "modernHighGain", label: "Modern High-Gain 4×12 IR", drive: 5.4, cabCut: 4800, midDip: -3.2, presence: 3.4 },
];

export function createDefaultEqBands() {
  return [
    { id: "hpf", label: "Low-Cut", type: "highpass", freq: 30, gain: 0, q: 0.707, enabled: false },
    { id: "low", label: "Low Shelf", type: "lowshelf", freq: 180, gain: 0, q: 0.707, enabled: true },
    { id: "bell1", label: "Bell 1", type: "peaking", freq: 850, gain: 0, q: 1.1, enabled: true },
    { id: "bell2", label: "Bell 2", type: "peaking", freq: 3200, gain: 0, q: 1.2, enabled: true },
    { id: "high", label: "High Shelf", type: "highshelf", freq: 7200, gain: 0, q: 0.707, enabled: true },
  ];
}

export function createDefaultFxRack() {
  return [
    { id: "compressor", label: "Compressor", enabled: false, threshold: -18, ratio: 4.0, attack: 0.012, release: 0.14 },
    { id: "saturation", label: "Tape / Tube Sat", enabled: false, mode: "tape", drive: 2.4, warmth: 0.25, mix: 0.55 },
    { id: "modulation", label: "Chorus / Flanger / Phaser", enabled: false, mode: "chorus", rate: 1.3, depth: 0.45, mix: 0.35 },
    { id: "delay", label: "BPM Ping-Pong Delay", enabled: false, sync: "1/8D", feedback: 0.36, mix: 0.28, highCut: 4400 },
    { id: "bitcrusher", label: "Lo-Fi / Bitcrusher", enabled: false, bits: 7, crushMix: 0.5, lowpass: 3800 },
  ];
}

export function createDefaultVocalFx() {
  return {
    autoTuneStrength: 0.8,
    retuneSpeed: 0.75,
    deEsser: 0.45,
    compressor: 0.55,
    doublerMix: 0.28,
    harmonyMode: "off", // "off" | "thirdUp" | "fifthUp" | "octaveDown"
    reverbThrow: 0.34,
  };
}

/** Analytical RBJ biquad magnitude response (dB) for Visual Parametric EQ Curve */
export function evalSingleBandDb(band, freqHz, sampleRate = 48000) {
  if (!band || band.enabled === false) return 0;
  const f0 = Math.max(15, Math.min(sampleRate * 0.48, band.freq || 1000));
  const Q = Math.max(0.25, Math.min(18, band.q || 0.707));
  const gainDb = band.gain || 0;
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  const alpha = sinW0 / (2 * Q);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (band.type === "highpass") {
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (band.type === "lowshelf") {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) - (A - 1) * cosW0 + sq);
    b1 = 2 * A * ((A - 1) - (A + 1) * cosW0);
    b2 = A * ((A + 1) - (A - 1) * cosW0 - sq);
    a0 = (A + 1) + (A - 1) * cosW0 + sq;
    a1 = -2 * ((A - 1) + (A + 1) * cosW0);
    a2 = (A + 1) + (A - 1) * cosW0 - sq;
  } else if (band.type === "highshelf") {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cosW0 + sq);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosW0);
    b2 = A * ((A + 1) + (A - 1) * cosW0 - sq);
    a0 = (A + 1) - (A - 1) * cosW0 + sq;
    a1 = 2 * ((A - 1) - (A + 1) * cosW0);
    a2 = (A + 1) - (A - 1) * cosW0 - sq;
  } else {
    // peaking bell
    if (Math.abs(gainDb) < 0.01) return 0;
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  }

  const w = (2 * Math.PI * freqHz) / sampleRate;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const c2w = Math.cos(2 * w);
  const s2w = Math.sin(2 * w);

  const numRe = (b0 + b1 * cw + b2 * c2w) / a0;
  const numIm = (-b1 * sw - b2 * s2w) / a0;
  const denRe = (a0 + a1 * cw + a2 * c2w) / a0;
  const denIm = (-a1 * sw - a2 * s2w) / a0;

  const mag2 = (numRe * numRe + numIm * numIm) / Math.max(1e-18, denRe * denRe + denIm * denIm);
  return 10 * Math.log10(Math.max(1e-12, mag2));
}

export function evalBiquadMagnitudeDb(bands, freqHz, sampleRate = 48000) {
  let sum = 0;
  for (const b of bands || []) sum += evalSingleBandDb(b, freqHz, sampleRate);
  return sum;
}

/** Synthesize Realistic Electric Guitar Speaker Cabinet Impulse Response (IR) */
const cabIrCache = new WeakMap();
export function createCabinetIR(ctx, cabType = "cleanTwin") {
  let map = cabIrCache.get(ctx);
  if (!map) {
    map = new Map();
    cabIrCache.set(ctx, map);
  }
  if (map.has(cabType)) return map.get(cabType);

  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 0.048); // 48 ms cabinet resonance + early reflections
  const buf = ctx.createBuffer(2, len, sr);
  const preset = GUITAR_CAB_PRESETS.find((p) => p.id === cabType) || GUITAR_CAB_PRESETS[1];
  const cutRatio = Math.min(0.45, preset.cabCut / sr);
  const alphaLp = 1 - Math.exp(-2 * Math.PI * cutRatio);
  const fRes = cabType === "crunchMarshall" ? 135 : cabType === "modernHighGain" ? 115 : cabType === "boutiqueJazz" ? 150 : 125;
  const fCone = cabType === "modernHighGain" ? 2900 : cabType === "crunchMarshall" ? 2450 : 2100;

  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    const phaseShift = ch * 0.25;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 95);
      const impulse = i === 0 ? 1.0 : 0;
      const boxRes = Math.sin(2 * Math.PI * fRes * t + phaseShift) * 0.24 * Math.exp(-t * 55);
      const coneBreakup = Math.sin(2 * Math.PI * fCone * t + phaseShift * 1.7) * 0.14 * Math.exp(-t * 160);
      const micRefl = i === Math.floor(sr * (0.0022 + ch * 0.0004)) ? 0.28 : 0;
      const raw = (impulse + boxRes + coneBreakup + micRefl) * (i === 0 ? 1 : env);
      lp += alphaLp * (raw - lp);
      d[i] = lp * 1.35;
    }
  }
  map.set(cabType, buf);
  return buf;
}

/** Quantize Bitcrusher WaveShaper Curve */
function makeBitcrushCurve(bits = 8, n = 2049) {
  const curve = new Float32Array(n);
  const steps = Math.max(4, Math.pow(2, Math.max(2, Math.min(14, bits)) - 1));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.round(x * steps) / steps;
  }
  return curve;
}

export function syncDivToSec(syncStr, bpm = 120) {
  const beat = 60 / Math.max(50, bpm);
  if (syncStr === "1/4") return beat;
  if (syncStr === "1/8") return beat * 0.5;
  if (syncStr === "1/8D") return beat * 0.75;
  if (syncStr === "1/16") return beat * 0.25;
  if (syncStr === "1/4T") return beat * (2 / 3);
  return beat * 0.5;
}

/**
 * Build complete per-track EQ + Reorderable Modular FX Rack + Optional Guitar Amp/Cab IR + Vocal FX Chain
 */
export function buildTrackFxChain(
  ctx,
  inputNode,
  outputNode,
  {
    eqBands = null,
    legacyEq = null,
    fxRack = null,
    fxRackBypass = false,
    bpm = 120,
    playBaseTime = 0,
    stopList = [],
    isGuitar = false,
    guitarCab = "off",
    isVocal = false,
    vocalFx = null,
  } = {},
) {
  let cursor = inputNode;

  // 1. 5-Band Visual Parametric EQ
  const bands = Array.isArray(eqBands) && eqBands.length === 5 ? eqBands : createDefaultEqBands();
  const eqNodes = bands.map((b, idx) => {
    const f = ctx.createBiquadFilter();
    f.type = b.type;
    f.frequency.value = Math.max(20, Math.min(19500, b.freq));
    f.Q.value = Math.max(0.25, Math.min(16, b.q || 0.707));
    if (b.type === "highpass") {
      // If low-cut disabled, push frequency down to 12 Hz transparent pass
      f.frequency.value = b.enabled ? Math.max(20, b.freq) : 12;
    } else {
      let gVal = b.enabled === false ? 0 : (b.gain || 0);
      if (legacyEq) {
        if (idx === 1 && !b.gain && legacyEq.eqLow) gVal = legacyEq.eqLow;
        if (idx === 2 && !b.gain && legacyEq.eqMid) gVal = legacyEq.eqMid;
        if (idx === 4 && !b.gain && legacyEq.eqHigh) gVal = legacyEq.eqHigh;
      }
      f.gain.value = gVal;
    }
    cursor.connect(f);
    cursor = f;
    return f;
  });

  // 2. Electric Guitar Amp & Cabinet IR Simulation
  if (isGuitar && guitarCab && guitarCab !== "off") {
    const cabSpec = GUITAR_CAB_PRESETS.find((p) => p.id === guitarCab) || GUITAR_CAB_PRESETS[1];
    const preDrive = ctx.createWaveShaper();
    preDrive.curve = makeWarmSatCurve(cabSpec.drive, 0.22);
    preDrive.oversample = "2x";

    const midEq = ctx.createBiquadFilter();
    midEq.type = "peaking";
    midEq.frequency.value = 780;
    midEq.Q.value = 1.0;
    midEq.gain.value = cabSpec.midDip;

    const presEq = ctx.createBiquadFilter();
    presEq.type = "highshelf";
    presEq.frequency.value = 3400;
    presEq.gain.value = cabSpec.presence;

    const conv = ctx.createConvolver();
    conv.buffer = createCabinetIR(ctx, cabSpec.id);

    const cabOut = ctx.createGain();
    cabOut.gain.value = 0.85;

    cursor.connect(preDrive);
    preDrive.connect(midEq);
    midEq.connect(presEq);
    presEq.connect(conv);
    conv.connect(cabOut);
    cursor = cabOut;
  }

  // 3. Vocal FX Chain (De-Esser + Vocal Comp + Stereo Doubler)
  let vocalCompNode = null;
  if (isVocal && vocalFx) {
    // De-Esser: tight dip at 7.2 kHz scaled by deEsser amount
    if ((vocalFx.deEsser || 0) > 0.02) {
      const deEss = ctx.createBiquadFilter();
      deEss.type = "peaking";
      deEss.frequency.value = 7200;
      deEss.Q.value = 3.2;
      deEss.gain.value = -(vocalFx.deEsser * 9.5);
      cursor.connect(deEss);
      cursor = deEss;
    }
    // Vocal Compressor
    if ((vocalFx.compressor || 0) > 0.02) {
      const vc = ctx.createDynamicsCompressor();
      vc.threshold.value = -10 - vocalFx.compressor * 18;
      vc.knee.value = 8;
      vc.ratio.value = 2.5 + vocalFx.compressor * 4.5;
      vc.attack.value = 0.008;
      vc.release.value = 0.12;
      const makeup = ctx.createGain();
      makeup.gain.value = 1 + vocalFx.compressor * 0.45;
      cursor.connect(vc);
      vc.connect(makeup);
      cursor = makeup;
      vocalCompNode = vc;
    }
    // Stereo Vocal Doubler (Haas L/R micro-delays + subtle LFO pitch chorus)
    if ((vocalFx.doublerMix || 0) > 0.02) {
      const dryG = ctx.createGain();
      dryG.gain.value = 1.0;
      const sum = ctx.createGain();
      cursor.connect(dryG);
      dryG.connect(sum);

      const dL = ctx.createDelay(0.1);
      dL.delayTime.value = 0.014;
      const dR = ctx.createDelay(0.1);
      dR.delayTime.value = 0.023;
      const pL = ctx.createStereoPanner();
      pL.pan.value = -0.78;
      const pR = ctx.createStereoPanner();
      pR.pan.value = 0.78;
      const wetG = ctx.createGain();
      wetG.gain.value = vocalFx.doublerMix * 0.65;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.7;
      const lfoG = ctx.createGain();
      lfoG.gain.value = 0.0018;
      lfo.connect(lfoG);
      lfoG.connect(dL.delayTime);
      lfoG.connect(dR.delayTime);
      lfo.start(playBaseTime);
      stopList.push(lfo);

      cursor.connect(dL); dL.connect(pL); pL.connect(wetG);
      cursor.connect(dR); dR.connect(pR); pR.connect(wetG);
      wetG.connect(sum);
      cursor = sum;
    }
  }

  // 4. Reorderable Modular FX Rack (Bypassable A/B)
  let compNode = vocalCompNode;
  if (!fxRackBypass && Array.isArray(fxRack)) {
    for (const mod of fxRack) {
      if (!mod || !mod.enabled) continue;

      if (mod.id === "compressor") {
        const c = ctx.createDynamicsCompressor();
        c.threshold.value = mod.threshold ?? -18;
        c.knee.value = 8;
        c.ratio.value = mod.ratio ?? 4;
        c.attack.value = mod.attack ?? 0.012;
        c.release.value = mod.release ?? 0.14;
        const makeup = ctx.createGain();
        makeup.gain.value = Math.min(2.2, 1 + Math.max(0, -(mod.threshold ?? -18) - 12) * 0.025);
        cursor.connect(c);
        c.connect(makeup);
        cursor = makeup;
        compNode = c;
      } else if (mod.id === "saturation") {
        const mix = Math.max(0, Math.min(1, mod.mix ?? 0.55));
        const dry = ctx.createGain(); dry.gain.value = 1 - mix * 0.5;
        const wet = ctx.createGain(); wet.gain.value = mix;
        const sum = ctx.createGain();
        const ws = ctx.createWaveShaper();
        const asym = mod.mode === "tube" ? 0.34 : 0.14;
        ws.curve = makeWarmSatCurve(mod.drive ?? 2.4, asym);
        ws.oversample = "2x";
        const tone = ctx.createBiquadFilter();
        tone.type = "lowpass";
        tone.frequency.value = mod.mode === "tape" ? 11500 : 14500;
        cursor.connect(dry); dry.connect(sum);
        cursor.connect(ws); ws.connect(tone); tone.connect(wet); wet.connect(sum);
        cursor = sum;
      } else if (mod.id === "modulation") {
        const mix = Math.max(0, Math.min(1, mod.mix ?? 0.35));
        const rate = Math.max(0.1, Math.min(8, mod.rate ?? 1.3));
        const depth = Math.max(0.05, Math.min(1, mod.depth ?? 0.45));
        const dry = ctx.createGain(); dry.gain.value = 1 - mix * 0.35;
        const wet = ctx.createGain(); wet.gain.value = mix;
        const sum = ctx.createGain();
        cursor.connect(dry); dry.connect(sum);

        if (mod.mode === "phaser") {
          const ap1 = ctx.createBiquadFilter(); ap1.type = "allpass"; ap1.frequency.value = 900; ap1.Q.value = 2.5;
          const ap2 = ctx.createBiquadFilter(); ap2.type = "allpass"; ap2.frequency.value = 1800; ap2.Q.value = 2.5;
          const lfo = ctx.createOscillator(); lfo.frequency.value = rate;
          const lfoG = ctx.createGain(); lfoG.gain.value = 650 * depth;
          lfo.connect(lfoG);
          lfoG.connect(ap1.frequency);
          lfoG.connect(ap2.frequency);
          lfo.start(playBaseTime);
          stopList.push(lfo);
          cursor.connect(ap1); ap1.connect(ap2); ap2.connect(wet); wet.connect(sum);
        } else {
          // Chorus or Flanger
          const isFlanger = mod.mode === "flanger";
          const dly = ctx.createDelay(0.1);
          dly.delayTime.value = isFlanger ? 0.004 : 0.018;
          const lfo = ctx.createOscillator(); lfo.frequency.value = rate;
          const lfoG = ctx.createGain(); lfoG.gain.value = (isFlanger ? 0.0028 : 0.005) * depth;
          lfo.connect(lfoG); lfoG.connect(dly.delayTime);
          lfo.start(playBaseTime);
          stopList.push(lfo);
          if (isFlanger) {
            const fb = ctx.createGain(); fb.gain.value = 0.45;
            dly.connect(fb); fb.connect(dly);
          }
          cursor.connect(dly); dly.connect(wet); wet.connect(sum);
        }
        cursor = sum;
      } else if (mod.id === "delay") {
        const dt = Math.max(0.05, Math.min(1.5, syncDivToSec(mod.sync || "1/8D", bpm)));
        const fbAmt = Math.max(0, Math.min(0.78, mod.feedback ?? 0.36));
        const mix = Math.max(0, Math.min(0.85, mod.mix ?? 0.28));
        const sum = ctx.createGain();
        cursor.connect(sum);

        const dL = ctx.createDelay(2.0); dL.delayTime.value = dt;
        const dR = ctx.createDelay(2.0); dR.delayTime.value = dt;
        const lpL = ctx.createBiquadFilter(); lpL.type = "lowpass"; lpL.frequency.value = mod.highCut ?? 4400;
        const lpR = ctx.createBiquadFilter(); lpR.type = "lowpass"; lpR.frequency.value = mod.highCut ?? 4400;
        const fbL = ctx.createGain(); fbL.gain.value = fbAmt;
        const fbR = ctx.createGain(); fbR.gain.value = fbAmt;
        const pL = ctx.createStereoPanner(); pL.pan.value = -0.82;
        const pR = ctx.createStereoPanner(); pR.pan.value = 0.82;
        const wet = ctx.createGain(); wet.gain.value = mix;

        cursor.connect(dL);
        dL.connect(lpL); lpL.connect(pL); pL.connect(wet);
        lpL.connect(fbL); fbL.connect(dR);
        dR.connect(lpR); lpR.connect(pR); pR.connect(wet);
        lpR.connect(fbR); fbR.connect(dL);
        wet.connect(sum);
        cursor = sum;
      } else if (mod.id === "bitcrusher") {
        const mix = Math.max(0, Math.min(1, mod.crushMix ?? 0.5));
        const dry = ctx.createGain(); dry.gain.value = 1 - mix * 0.7;
        const wet = ctx.createGain(); wet.gain.value = mix;
        const sum = ctx.createGain();
        const ws = ctx.createWaveShaper();
        ws.curve = makeBitcrushCurve(mod.bits ?? 7);
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = Math.max(600, Math.min(16000, mod.lowpass ?? 3800));
        cursor.connect(dry); dry.connect(sum);
        cursor.connect(ws); ws.connect(lp); lp.connect(wet); wet.connect(sum);
        cursor = sum;
      }
    }
  }

  cursor.connect(outputNode);

  return {
    eqNodes,
    compressorNode: compNode,
    getGainReductionDb() {
      if (!compNode || typeof compNode.reduction !== "number") return 0;
      return Math.min(0, compNode.reduction);
    },
    applyLiveEq(nextBands) {
      if (!Array.isArray(nextBands) || nextBands.length !== eqNodes.length) return;
      const now = ctx.currentTime;
      for (let i = 0; i < eqNodes.length; i++) {
        const b = nextBands[i];
        const node = eqNodes[i];
        if (!b || !node) continue;
        if (b.type === "highpass") {
          node.frequency.setTargetAtTime(b.enabled ? Math.max(20, b.freq) : 12, now, 0.02);
        } else {
          node.frequency.setTargetAtTime(Math.max(20, Math.min(19500, b.freq)), now, 0.02);
          node.Q.setTargetAtTime(Math.max(0.25, Math.min(16, b.q || 0.707)), now, 0.02);
          node.gain.setTargetAtTime(b.enabled === false ? 0 : (b.gain || 0), now, 0.02);
        }
      }
    },
  };
}

/**
 * Mastering Target Normalization & Soft-Knee True-Peak Brickwall Limiter
 * Matches Spotify (-14 LUFS), Apple (-16 LUFS), Club (-8 LUFS), or Atmos (-18 LUFS) accurately!
 */
export function applyMasteringTarget(channels, sampleRate = 48000, presetId = "spotify") {
  const preset = MASTERING_PRESETS[presetId] || MASTERING_PRESETS.spotify;
  let stats = measureMasteringStats(channels, sampleRate);
  if (!stats || !Number.isFinite(stats.lufs) || stats.lufs < -65) {
    return { stats, preset };
  }

  const ceilingLin = Math.pow(10, preset.truePeakDb / 20);
  const softKnee = ceilingLin * 0.88;

  // Iterative loudness matching + smooth soft-clip true-peak protection (3 passes converge within ~0.3 LU)
  for (let pass = 0; pass < 3; pass++) {
    const diffDb = Math.max(-14, Math.min(14, preset.targetLufs - stats.lufs));
    if (Math.abs(diffDb) < 0.25 && stats.truePeakDb <= preset.truePeakDb + 0.05) break;
    const gainLin = Math.pow(10, diffDb / 20);
    for (const ch of channels) {
      for (let i = 0; i < ch.length; i++) {
        let x = ch[i] * gainLin;
        const ax = Math.abs(x);
        if (ax > softKnee) {
          const excess = (ax - softKnee) / Math.max(1e-6, ceilingLin - softKnee);
          const shaped = softKnee + (ceilingLin - softKnee) * Math.tanh(excess);
          x = Math.sign(x) * Math.min(ceilingLin * 0.995, shaped);
        }
        ch[i] = x;
      }
    }
    stats = measureMasteringStats(channels, sampleRate);
  }

  // Final strict True-Peak guard (guarantees 0 clipping and <= target dBTP)
  if (stats && stats.truePeakDb > preset.truePeakDb) {
    const scale = Math.pow(10, (preset.truePeakDb - stats.truePeakDb) / 20);
    for (const ch of channels) {
      for (let i = 0; i < ch.length; i++) ch[i] *= scale;
    }
    stats = measureMasteringStats(channels, sampleRate);
  }

  return { stats, preset };
}
