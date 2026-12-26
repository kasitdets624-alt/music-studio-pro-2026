// Pitch Detection (YIN), Key-Locked Vocal Auto-Tune, Hum-to-Melody Audio->MIDI,
// Diatonic Chord Suggestion & Audio BPM Estimation

import { NOTE_NAMES, SCALES, clampMidi } from "../composer/theory.js";

export const freqToMidi = (hz) => (hz > 0 ? 69 + 12 * Math.log2(hz / 440) : 0);
export const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

/**
 * YIN fundamental frequency estimator (80 Hz - 1100 Hz)
 * @param {Float32Array} frame
 * @param {number} sampleRate
 * @param {number} threshold
 * @returns {{ freq: number, confidence: number, rms: number }}
 */
export function detectPitchYIN(frame, sampleRate = 48000, threshold = 0.16) {
  const n = frame.length;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += frame[i] * frame[i];
  const rms = Math.sqrt(energy / Math.max(1, n));
  if (rms < 0.012) return { freq: 0, confidence: 0, rms };

  const minLag = Math.max(16, Math.floor(sampleRate / 1100));
  const maxLag = Math.min(Math.floor(n / 2) - 1, Math.floor(sampleRate / 75));
  if (maxLag <= minLag) return { freq: 0, confidence: 0, rms };

  const diff = new Float32Array(maxLag + 1);
  const half = Math.floor(n / 2);
  for (let tau = minLag; tau <= maxLag; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const d = frame[i] - frame[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxLag + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;
  }

  let bestTau = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) tau++;
      bestTau = tau;
      break;
    }
  }
  if (bestTau === -1) {
    let minVal = 1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (minVal > 0.36 || bestTau < minLag) return { freq: 0, confidence: 0, rms };
  }

  // Parabolic interpolation around bestTau
  let refinedTau = bestTau;
  if (bestTau > minLag && bestTau < maxLag) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      refinedTau = bestTau + (s2 - s0) / denom;
    }
  }

  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  return { freq: sampleRate / refinedTau, confidence, rms };
}

/** Snap fractional MIDI pitch to the nearest note in the target Key & Scale */
export function snapMidiToScale(midiFloat, keyRoot = 0, scaleName = "major") {
  const steps = SCALES[scaleName] || SCALES.major;
  const pcs = steps.map((s) => ((keyRoot + s) % 12 + 12) % 12);
  const rounded = Math.round(midiFloat);
  let bestMidi = rounded;
  let bestDist = Infinity;
  for (let m = rounded - 3; m <= rounded + 3; m++) {
    const pc = ((m % 12) + 12) % 12;
    if (pcs.includes(pc)) {
      const dist = Math.abs(m - midiFloat);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = m;
      }
    }
  }
  return bestMidi;
}

/**
 * Hum-to-Melody: Convert monophonic audio samples into quantized MIDI notes
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {{ keyRoot?: number, scale?: string, bpm?: number, quantize?: boolean, startSecOffset?: number, minNoteSec?: number }} opts
 */
export function detectPitchTimeline(
  samples,
  sampleRate = 48000,
  { keyRoot = 0, scale = "major", bpm = 110, quantize = true, startSecOffset = 0, minNoteSec = 0.085 } = {},
) {
  if (!samples || samples.length < 1024) return [];
  const winSize = Math.min(2048, Math.max(1024, 1 << Math.round(Math.log2(sampleRate * 0.042))));
  const hopSize = Math.floor(winSize / 4);
  const frames = [];

  for (let pos = 0; pos + winSize <= samples.length; pos += hopSize) {
    const slice = samples.subarray(pos, pos + winSize);
    const est = detectPitchYIN(slice, sampleRate, 0.17);
    const rawMidi = est.freq > 0 ? freqToMidi(est.freq) : 0;
    const snapped = rawMidi > 0 ? (quantize ? snapMidiToScale(rawMidi, keyRoot, scale) : Math.round(rawMidi)) : 0;
    frames.push({
      time: pos / sampleRate,
      midi: est.confidence >= 0.55 ? snapped : 0,
      rms: est.rms,
    });
  }

  // Median filter (3-frame) to eliminate single-frame octave glitches
  for (let i = 1; i < frames.length - 1; i++) {
    const a = frames[i - 1].midi;
    const b = frames[i].midi;
    const c = frames[i + 1].midi;
    if (a === c && b !== a) frames[i].midi = a;
  }

  const rawNotes = [];
  let cur = null;
  const hopSec = hopSize / sampleRate;
  for (const f of frames) {
    if (f.midi > 0) {
      if (cur && Math.abs(cur.midi - f.midi) === 0) {
        cur.dur = f.time + hopSec - cur.time;
        cur.maxRms = Math.max(cur.maxRms, f.rms);
      } else {
        if (cur && cur.dur >= minNoteSec) rawNotes.push(cur);
        cur = { time: f.time, dur: hopSec, midi: clampMidi(f.midi, 42, 92), maxRms: f.rms };
      }
    } else if (cur) {
      if (cur.dur >= minNoteSec) rawNotes.push(cur);
      cur = null;
    }
  }
  if (cur && cur.dur >= minNoteSec) rawNotes.push(cur);

  // Quantize to 1/16th grid relative to BPM
  const gridSec = 60 / Math.max(50, bpm) / 4;
  return rawNotes.map((n) => {
    const qTime = quantize ? Math.round(n.time / gridSec) * gridSec : n.time;
    const qDur = Math.max(gridSec, quantize ? Math.round(n.dur / gridSec) * gridSec : n.dur);
    const vel = Math.max(0.45, Math.min(0.95, n.maxRms * 3.2));
    return {
      time: +(startSecOffset + qTime).toFixed(4),
      dur: +qDur.toFixed(4),
      midi: n.midi,
      vel: +vel.toFixed(2),
      vowel: "a",
      slideFrom: null,
    };
  });
}

/**
 * Chord Suggestion from Detected Melody Notes (matches each bar against diatonic triads/7ths)
 */
export function suggestChordsForMelody(notes, keyRoot = 0, scaleName = "major", secPerBar = 2.0, maxBars = 8) {
  const isMinor = scaleName === "minor";
  const palette = isMinor
    ? [
        { deg: 0, q: "min7", pcs: [0, 3, 7, 10] },
        { deg: 3, q: "maj7", pcs: [3, 7, 10, 2] },
        { deg: 5, q: "min7", pcs: [5, 8, 0, 3] },
        { deg: 7, q: "min7", pcs: [7, 10, 2, 5] },
        { deg: 8, q: "maj7", pcs: [8, 0, 3, 7] },
        { deg: 10, q: "dom7", pcs: [10, 2, 5, 8] },
      ]
    : [
        { deg: 0, q: "maj9", pcs: [0, 4, 7, 11, 2] },
        { deg: 2, q: "min9", pcs: [2, 5, 9, 0, 4] },
        { deg: 4, q: "min7", pcs: [4, 7, 11, 2] },
        { deg: 5, q: "maj9", pcs: [5, 9, 0, 4, 7] },
        { deg: 7, q: "dom9", pcs: [7, 11, 2, 5, 9] },
        { deg: 9, q: "min9", pcs: [9, 0, 4, 7, 11] },
      ];

  const suggestions = [];
  const barCount = Math.max(1, Math.min(maxBars, Math.ceil((notes.reduce((m, n) => Math.max(m, n.time + n.dur), 0) || secPerBar) / secPerBar)));

  for (let b = 0; b < barCount; b++) {
    const bStart = b * secPerBar;
    const bEnd = (b + 1) * secPerBar;
    const barNotes = notes.filter((n) => n.time < bEnd && n.time + n.dur > bStart);
    let best = palette[0];
    let bestScore = -Infinity;

    for (const cand of palette) {
      let score = 0;
      const absPcs = cand.pcs.map((p) => (keyRoot + p) % 12);
      for (const n of barNotes) {
        const pc = ((n.midi % 12) + 12) % 12;
        const idx = absPcs.indexOf(pc);
        const weight = Math.max(0.2, n.dur);
        if (idx === 0) score += 3.2 * weight;
        else if (idx === 1 || idx === 2) score += 2.4 * weight;
        else if (idx >= 3) score += 1.4 * weight;
        else score -= 0.8 * weight;
      }
      // Prefer variety from previous bar
      if (b > 0 && suggestions[b - 1].deg === cand.deg) score -= 0.9;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    const rootPc = (keyRoot + best.deg) % 12;
    suggestions.push({
      bar: b,
      deg: best.deg,
      q: best.q,
      symbol: `${NOTE_NAMES[rootPc]}${best.q === "maj" ? "" : best.q}`,
    });
  }
  return suggestions;
}

/**
 * Key-Locked Vocal Auto-Tune / Pitch Correction via Genuine Formant-Preserving TD-PSOLA
 * (Time-Domain Pitch-Synchronous Overlap-Add): places Hann-windowed pitch periods spaced at target T1 = sr / targetFreq!
 * Also supports diatonic harmony synthesis (+3rd / +5th / -Octave) via harmonyScaleSteps.
 */
export function correctVocalPitchBuffer(
  samples,
  sampleRate = 48000,
  keyRoot = 0,
  scaleName = "major",
  { strength = 0.85, retuneSpeed = 0.75, harmonyScaleSteps = 0 } = {},
) {
  const n = samples.length;
  if (!n || (strength <= 0.01 && harmonyScaleSteps === 0)) return samples.slice();

  const scaleSteps = SCALES[scaleName] || SCALES.major;
  const shiftScaleDegree = (midiNote, degreeShift) => {
    if (!degreeShift) return midiNote;
    const rel = ((midiNote - keyRoot) % 12 + 12) % 12;
    let idx = scaleSteps.indexOf(rel);
    if (idx === -1) idx = 0;
    const oct = Math.floor((midiNote - keyRoot) / 12);
    const nextTotal = idx + degreeShift;
    const nextOct = oct + Math.floor(nextTotal / scaleSteps.length);
    const nextIdx = ((nextTotal % scaleSteps.length) + scaleSteps.length) % scaleSteps.length;
    return keyRoot + nextOct * 12 + scaleSteps[nextIdx];
  };

  // Step 1: Analyze local f0 and target frequency across short analysis frames
  const anaWin = 1536;
  const anaHop = 256;
  const numFrames = Math.max(1, Math.ceil(n / anaHop));
  const srcFreqs = new Float32Array(numFrames);
  const tgtFreqs = new Float32Array(numFrames);
  const alpha = Math.max(0.15, Math.min(0.98, retuneSpeed));
  let smoothTgt = 0;

  for (let f = 0; f < numFrames; f++) {
    const pos = Math.min(Math.max(0, n - anaWin), f * anaHop);
    const slice = samples.subarray(pos, Math.min(n, pos + anaWin));
    const est = detectPitchYIN(slice, sampleRate, 0.18);
    if (est.freq > 65 && est.confidence >= 0.50) {
      const curMidi = freqToMidi(est.freq);
      const snappedMidi = snapMidiToScale(curMidi, keyRoot, scaleName);
      const goalMidi = shiftScaleDegree(snappedMidi, harmonyScaleSteps);
      const finalMidi = harmonyScaleSteps !== 0 ? goalMidi : curMidi + (goalMidi - curMidi) * strength;
      const desiredHz = midiToFreq(finalMidi);
      smoothTgt = smoothTgt > 0 ? smoothTgt * (1 - alpha) + desiredHz * alpha : desiredHz;
      srcFreqs[f] = est.freq;
      tgtFreqs[f] = smoothTgt;
    } else {
      srcFreqs[f] = 0;
      tgtFreqs[f] = 0;
      smoothTgt = 0;
    }
  }

  // Step 2: TD-PSOLA Synthesis — step output cursor by target period T1 and align grain center to local pitch peak
  const out = new Float32Array(n);
  const norm = new Float32Array(n);
  let outPos = 0;

  while (outPos < n) {
    const fIdx = Math.min(numFrames - 1, Math.floor(outPos / anaHop));
    const f0 = srcFreqs[fIdx];
    const f1 = tgtFreqs[fIdx];

    if (f0 <= 65 || f1 <= 65) {
      // Unvoiced / consonant / silence: transparent copy with small smooth hop
      const hop = 128;
      const half = hop;
      const c = Math.round(outPos);
      for (let k = -half; k <= half; k++) {
        const idx = c + k;
        if (idx < 0 || idx >= n) continue;
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / half));
        out[idx] += samples[idx] * w;
        norm[idx] += w;
      }
      outPos += hop;
      continue;
    }

    const T0 = sampleRate / f0;
    const T1 = sampleRate / f1;
    // Locate nearest positive peak near outPos within one source pitch period for phase-locked grain extraction
    const searchCenter = Math.round(outPos);
    const searchHalf = Math.max(4, Math.floor(T0 * 0.5));
    let peakIdx = searchCenter;
    let bestVal = -Infinity;
    const lo = Math.max(0, searchCenter - searchHalf);
    const hi = Math.min(n - 1, searchCenter + searchHalf);
    for (let i = lo; i <= hi; i++) {
      if (samples[i] > bestVal) {
        bestVal = samples[i];
        peakIdx = i;
      }
    }

    // Extract Hann-windowed grain of width 2 * T0 centered on peakIdx, place centered at outPos
    const halfW = Math.max(16, Math.round(T0));
    const outCenter = Math.round(outPos);
    for (let k = -halfW; k <= halfW; k++) {
      const dst = outCenter + k;
      const src = peakIdx + k;
      if (dst < 0 || dst >= n || src < 0 || src >= n) continue;
      const w = 0.5 * (1 + Math.cos((Math.PI * k) / halfW));
      out[dst] += samples[src] * w;
      norm[dst] += w;
    }
    outPos += T1;
  }

  for (let i = 0; i < n; i++) {
    out[i] = norm[i] > 1e-4 ? out[i] / Math.max(1.0, norm[i]) : 0;
  }
  return out;
}

/**
 * Estimate Audio BPM (65 - 175 BPM) via onset energy envelope autocorrelation
 */
export function estimateAudioBpm(samples, sampleRate = 48000) {
  if (!samples || samples.length < sampleRate) return 120;
  const maxSamples = Math.min(samples.length, sampleRate * 24);
  const hop = Math.max(256, Math.floor(sampleRate / 100)); // ~100 Hz envelope
  const envRate = sampleRate / hop;
  const frames = Math.floor(maxSamples / hop);
  const env = new Float32Array(frames);

  let prevE = 0;
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const base = f * hop;
    for (let i = 0; i < hop; i++) e += Math.abs(samples[base + i]);
    e /= hop;
    env[f] = Math.max(0, e - prevE);
    prevE = e * 0.72 + prevE * 0.28;
  }

  const minBpm = 68;
  const maxBpm = 172;
  const minLag = Math.floor((60 / maxBpm) * envRate);
  const maxLag = Math.min(Math.floor(frames / 2), Math.ceil((60 / minBpm) * envRate));

  let bestLag = Math.round((60 / 120) * envRate);
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const lim = frames - lag;
    for (let i = 0; i < lim; i++) sum += env[i] * env[i + lag];
    const score = sum / Math.max(1, lim);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  let bpm = Math.round((60 * envRate) / Math.max(1, bestLag));
  while (bpm < 72) bpm *= 2;
  while (bpm > 168) bpm = Math.round(bpm / 2);
  return Math.max(60, Math.min(180, bpm));
}
