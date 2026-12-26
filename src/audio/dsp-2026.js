// เอนจินเสียง 2026 DSP คุณภาพสูง: Convolution IR 3 ชั้น, TR-808 Metallic Hi-Hats, Dual-Detuned Analog Reese & 808,
// Juno/Supersaw Pads, 3-Formant Vocal Lead พร้อม Natural Vibrato + Breathy Air, Orbit Arp, Transition FX และ Live Triggers

function makeRng(seed = 2026) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** สร้าง WaveShaper โค้งอิ่มตัวแบบไม่สมมาตร (เพิ่มฮาร์มอนิกคู่ที่ 2 อบอุ่น ไม่แตกแข็ง) */
export function makeWarmSatCurve(drive = 2.2, asym = 0.25, n = 1025) {
  const curve = new Float32Array(n);
  const mid = (n - 1) / 2;
  for (let i = 0; i < n; i++) {
    const x = (i - mid) / mid;
    const raw = Math.tanh(drive * (x + asym * x * x)) - Math.tanh(drive * 0);
    curve[i] = raw / (Math.tanh(drive * (1 + asym)) || 1);
  }
  curve[mid] = 0;
  return curve;
}

/** สร้างบัฟเฟอร์ Noise คงที่ (ไม่สุ่มต่างกันเวลาเรนเดอร์) */
export function makeNoiseBuffer(ctx, seconds = 2.0, pink = false, seed = 9001) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  const rng = makeRng(seed);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = rng() * 2 - 1;
      if (!pink) {
        d[i] = w;
      } else {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.96300 * b1 + w * 0.2965164;
        b2 = 0.57000 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
      }
    }
  }
  return buf;
}

/** สร้างบัฟเฟอร์โลหะ TR-808 6-Partial Shimmer คงที่สำหรับไฮแฮทที่คมชัดทันสมัย (ไม่กิน CPU 6 osc ต่อเม็ด) */
export function makeMetallicHatBuffer(ctx, seconds = 0.65) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const ratios = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];
  const rng = makeRng(8082026);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let sum = 0;
    for (let k = 0; k < ratios.length; k++) {
      sum += Math.sin(2 * Math.PI * ratios[k] * 10 * t) >= 0 ? 1 : -1;
    }
    const noise = (rng() * 2 - 1) * 0.65;
    d[i] = (sum / ratios.length) * 0.58 + noise * 0.42;
  }
  return buf;
}

/** สร้าง Impulse Response ของห้องเสียงจริง 3 ชั้นความลึก (Front-to-Back Depth): Plate / Room / Hall (cached per AudioContext) */
const irCache = new WeakMap();
export function createStudioIR(ctx, type = "room") {
  let ctxMap = irCache.get(ctx);
  if (!ctxMap) {
    ctxMap = new Map();
    irCache.set(ctx, ctxMap);
  }
  if (ctxMap.has(type)) return ctxMap.get(type);

  const sr = ctx.sampleRate;
  const spec =
    type === "plate"
      ? { dur: 1.15, preDelay: 0.018, rt60: 1.05, damp: 0.28, seed: 101 }
      : type === "hall"
        ? { dur: 3.1, preDelay: 0.055, rt60: 2.8, damp: 0.55, seed: 303 }
        : { dur: 1.7, preDelay: 0.032, rt60: 1.5, damp: 0.42, seed: 202 };

  const len = Math.floor(sr * spec.dur);
  const buf = ctx.createBuffer(2, len, sr);
  const rng = makeRng(spec.seed);
  const preN = Math.floor(spec.preDelay * sr);
  const decayK = 6.91 / (spec.rt60 * sr);

  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = preN; i < len; i++) {
      const t = i - preN;
      const env = Math.exp(-decayK * t) * Math.min(1, t / (0.008 * sr));
      const raw = (rng() * 2 - 1) * env;
      lp = lp * spec.damp + raw * (1 - spec.damp);
      d[i] = lp * 0.35;
    }
  }
  ctxMap.set(type, buf);
  return buf;
}

/** บัฟเฟอร์แผ่นเสียงไวนิลอบอุ่นเบาๆ สำหรับแนว Lo-Fi */
function makeVinylBuffer(ctx, seconds = 6.0) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  const rng = makeRng(1977);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let hiss = 0;
    for (let i = 0; i < len; i++) {
      hiss = hiss * 0.85 + (rng() * 2 - 1) * 0.012;
      const crackle = rng() < 0.0005 ? (rng() * 2 - 1) * 0.24 : 0;
      d[i] = hiss + crackle;
    }
  }
  return buf;
}

const m2f = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

const noiseCache = new WeakMap();
function getDrumBuffers(ctx) {
  let entry = noiseCache.get(ctx);
  if (!entry) {
    entry = {
      white: makeNoiseBuffer(ctx, 1.5, false, 707),
      pink: makeNoiseBuffer(ctx, 1.5, true, 808),
      hat808: makeMetallicHatBuffer(ctx, 0.65),
      vinyl: makeVinylBuffer(ctx, 6.0),
      satCurve: makeWarmSatCurve(1.9, 0.2),
    };
    noiseCache.set(ctx, entry);
  }
  return entry;
}

function scheduleSingleDrum(ctx, dest, bufs, type, t, v, panVal, seedOffset = 0, drumStyle = "rnb2026", stopList = null) {
  const hitGain = ctx.createGain();
  const panner = ctx.createStereoPanner();
  // Round-robin micro-variation (4-layer cycle: subtle pitch/filter/pan drift so hits never sound robotic)
  const rrIdx = Math.abs(Math.floor(seedOffset)) % 4;
  const rrPitch = [1.0, 1.014, 0.988, 1.007][rrIdx];
  const rrBright = [1.0, 1.08, 0.93, 1.04][rrIdx];
  const rrPan = ((rrIdx - 1.5) * 0.025) * (type === "kick" ? 0 : 1);
  panner.pan.setValueAtTime(Math.max(-1, Math.min(1, (panVal || 0) + rrPan)), t);
  hitGain.connect(panner);
  panner.connect(dest);

  const push = (...nodes) => {
    if (stopList) stopList.push(...nodes);
  };

  if (type === "kick") {
    const isTrap = drumStyle === "trap2026";
    const isElectro = drumStyle === "electro2026";
    const isLofi = drumStyle === "lofi2026";
    const startHz = (isElectro ? 175 : isTrap ? 165 : isLofi ? 128 : 155) * (0.95 + v * 0.1) * rrPitch;
    const endHz = (isTrap ? 42 : isLofi ? 48 : 45) * (0.99 + (rrPitch - 1) * 0.25);
    const decayS = isLofi ? 0.26 : isTrap ? 0.34 : 0.29;

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(54, t + 0.032);
    osc.frequency.exponentialRampToValueAtTime(endHz, t + decayS * 0.8);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(v * 0.92, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t + decayS);

    const shaper = ctx.createWaveShaper();
    shaper.curve = bufs.satCurve;
    osc.connect(shaper);
    shaper.connect(env);
    env.connect(hitGain);

    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = bufs.white;
    const hp = ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.setValueAtTime((isLofi ? 1600 : 2750) * (0.85 + v * 0.3) * rrBright, t);
    hp.Q.value = 1.25;
    const cEnv = ctx.createGain();
    cEnv.gain.setValueAtTime(v * v * (isLofi ? 0.24 : 0.40), t);
    cEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);
    clickSrc.connect(hp);
    hp.connect(cEnv);
    cEnv.connect(hitGain);

    osc.start(t);
    osc.stop(t + decayS + 0.02);
    clickSrc.start(t, (seedOffset * 0.13) % 0.8, 0.02);
    push(osc, clickSrc);
  } else if (type === "snare") {
    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(220 * rrPitch, t);
    body.frequency.exponentialRampToValueAtTime(142 * rrPitch, t + 0.07);
    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(v * 0.48, t);
    bEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.135);
    body.connect(bEnv);
    bEnv.connect(hitGain);

    const nz = ctx.createBufferSource();
    nz.buffer = bufs.white;
    const bp = ctx.createBiquadFilter();
    bp.type = "highpass";
    bp.frequency.setValueAtTime((1150 + v * 450) * rrBright, t);
    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0001, t);
    nEnv.gain.linearRampToValueAtTime(v * (0.48 + v * 0.14), t + 0.002);
    nEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.15 + v * 0.05);
    nz.connect(bp);
    bp.connect(nEnv);
    nEnv.connect(hitGain);

    body.start(t);
    body.stop(t + 0.15);
    nz.start(t, (seedOffset * 0.19) % 0.9, 0.22);
    push(body, nz);
  } else if (type === "clap") {
    const nz = ctx.createBufferSource();
    nz.buffer = bufs.pink;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1620, t);
    bp.Q.value = 0.85;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(v * 0.54, t + 0.002);
    env.gain.linearRampToValueAtTime(v * 0.12, t + 0.011);
    env.gain.linearRampToValueAtTime(v * 0.62, t + 0.016);
    env.gain.linearRampToValueAtTime(v * 0.16, t + 0.024);
    env.gain.linearRampToValueAtTime(v * 0.58, t + 0.030);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    nz.connect(bp);
    bp.connect(env);
    env.connect(hitGain);
    nz.start(t, (seedOffset * 0.23) % 0.8, 0.25);
    push(nz);
  } else if (type === "rim") {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(790, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.025);
    const env = ctx.createGain();
    env.gain.setValueAtTime(v * 0.45, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    osc.connect(env);
    env.connect(hitGain);
    osc.start(t);
    osc.stop(t + 0.06);
    push(osc);
  } else if (type === "chat" || type === "ohat") {
    // TR-808 Metallic 6-partial shimmer buffer + HPF/LPF Velocity brightness
    const dur = type === "ohat" ? 0.29 : 0.052;
    const src = ctx.createBufferSource();
    src.buffer = bufs.hat808;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(type === "ohat" ? 5800 : 7200, t);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(8800 + v * 5800, t);
    const env = ctx.createGain();
    const amp = type === "ohat" ? v * 0.23 : v * 0.19;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(amp, t + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(hp);
    hp.connect(lp);
    lp.connect(env);
    env.connect(hitGain);
    src.start(t, (seedOffset * 0.11) % 0.25, Math.min(0.62, dur + 0.02));
    push(src);
  } else if (type === "ride" || type === "crash") {
    const dur = type === "crash" ? 1.48 : 0.54;
    const nz = ctx.createBufferSource();
    nz.buffer = bufs.white;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(type === "crash" ? 4200 : 5200, t);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(10000 + v * 4600, t);
    const env = ctx.createGain();
    const amp = type === "crash" ? v * 0.34 : v * 0.20;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(amp, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    nz.connect(hp);
    hp.connect(lp);
    lp.connect(env);
    env.connect(hitGain);
    nz.start(t, (seedOffset * 0.31) % 0.7, Math.min(1.48, dur + 0.03));
    push(nz);
  } else if (type === "shaker") {
    const nz = ctx.createBufferSource();
    nz.buffer = bufs.pink;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(7600, t);
    bp.Q.value = 1.6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(v * 0.22, t + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
    nz.connect(bp);
    bp.connect(env);
    env.connect(hitGain);
    nz.start(t, (seedOffset * 0.17) % 0.8, 0.08);
    push(nz);
  } else if (type === "tomH" || type === "tomM" || type === "tomL") {
    const baseHz = type === "tomH" ? 190 : type === "tomM" ? 135 : 92;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(baseHz * 1.45, t);
    osc.frequency.exponentialRampToValueAtTime(baseHz, t + 0.09);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(v * 0.65, t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    osc.connect(env);
    env.connect(hitGain);
    osc.start(t);
    osc.stop(t + 0.26);
    push(osc);
  }
}

/** 1. กลองสมัยใหม่ 2026: Layered Kick + Snare + Clap + TR-808 Metallic Hats + Lo-Fi Vinyl Texture */
export function scheduleModernDrums(ctx, dest, drums, startOffset, playBaseTime, stopList, drumStyle = "rnb2026", durationSec = 0) {
  const bufs = getDrumBuffers(ctx);

  if (drumStyle === "lofi2026" && durationSec > startOffset) {
    const vSrc = ctx.createBufferSource();
    vSrc.buffer = bufs.vinyl;
    vSrc.loop = true;
    const vGain = ctx.createGain();
    vGain.gain.value = 0.065;
    vSrc.connect(vGain);
    vGain.connect(dest);
    vSrc.start(playBaseTime);
    vSrc.stop(playBaseTime + Math.max(0.1, durationSec - startOffset));
    stopList.push(vSrc);
  }

  for (const ev of drums) {
    if (ev.time < startOffset - 0.02) continue;
    const t = playBaseTime + Math.max(0, ev.time - startOffset);
    scheduleSingleDrum(ctx, dest, bufs, ev.type, t, ev.vel, ev.pan || 0, ev.time, drumStyle, stopList);
  }
}

/** 2. เบส 2026: Dual-Detuned Analog Reese (±11 cents + Moving LPF) หรือ Warm Saturated Sub-808 / Log-Drum */
export function scheduleModernBass(ctx, dest, bassNotes, style, startOffset, playBaseTime, stopList) {
  const satCurve = makeWarmSatCurve(style === "reeseRolling" ? 2.5 : 1.9, 0.28);
  const lpf = ctx.createBiquadFilter();
  lpf.type = "lowpass";
  lpf.frequency.value = style === "reeseRolling" ? 920 : style === "log808" ? 720 : 580;
  lpf.Q.value = style === "reeseRolling" ? 1.4 : 0.8;
  lpf.connect(dest);

  for (const n of bassNotes) {
    if (n.time + n.dur < startOffset) continue;
    const t = playBaseTime + Math.max(0, n.time - startOffset);
    const dur = Math.max(0.06, n.dur - Math.max(0, startOffset - n.time));
    const hz = m2f(n.midi);

    const env = ctx.createGain();
    const peakV = n.vel * (style === "reeseRolling" ? 0.50 : 0.72);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peakV, t + 0.008);
    env.gain.exponentialRampToValueAtTime(Math.max(0.08, peakV * 0.44), t + Math.min(dur * 0.8, 0.34));
    env.gain.setValueAtTime(Math.max(0.05, peakV * 0.40), t + dur * 0.85);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.045);

    const noteBus = ctx.createGain();
    const localShaper = ctx.createWaveShaper();
    localShaper.curve = satCurve;

    const noteFilter = ctx.createBiquadFilter();
    noteFilter.type = "lowpass";
    noteFilter.frequency.setValueAtTime(style === "reeseRolling" ? 1200 : 880, t);
    noteFilter.frequency.exponentialRampToValueAtTime(style === "reeseRolling" ? 420 : 280, t + Math.min(dur, 0.38));

    // Mono clean sine sub underneath (< 100 Hz)
    const sub = ctx.createOscillator();
    sub.type = "sine";
    if (n.glide && n.prevMidi) {
      sub.frequency.setValueAtTime(m2f(n.prevMidi), t);
      sub.frequency.exponentialRampToValueAtTime(hz, t + 0.075);
    } else {
      sub.frequency.setValueAtTime(hz, t);
    }
    const gSub = ctx.createGain();
    gSub.gain.value = 0.66;
    sub.connect(gSub);
    gSub.connect(noteBus);

    if (style === "reeseRolling") {
      // Dual-detuned sawtooth Reese
      for (const det of [-11, 11]) {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.detune.value = det;
        if (n.glide && n.prevMidi) {
          osc.frequency.setValueAtTime(m2f(n.prevMidi), t);
          osc.frequency.exponentialRampToValueAtTime(hz, t + 0.075);
        } else {
          osc.frequency.setValueAtTime(hz, t);
        }
        const g = ctx.createGain();
        g.gain.value = 0.32;
        osc.connect(localShaper);
        localShaper.connect(noteFilter);
        noteFilter.connect(g);
        g.connect(noteBus);
        osc.start(t);
        osc.stop(t + dur + 0.06);
        stopList.push(osc);
      }
    } else {
      const osc = ctx.createOscillator();
      osc.type = style === "log808" ? "triangle" : "triangle";
      if (n.glide && n.prevMidi) {
        osc.frequency.setValueAtTime(m2f(n.prevMidi), t);
        osc.frequency.exponentialRampToValueAtTime(hz, t + 0.075);
      } else {
        osc.frequency.setValueAtTime(hz * (style === "log808" ? 2.1 : 1.45), t);
        osc.frequency.exponentialRampToValueAtTime(hz, t + (style === "log808" ? 0.042 : 0.028));
      }
      const gOsc = ctx.createGain();
      gOsc.gain.value = 0.56;
      osc.connect(localShaper);
      localShaper.connect(noteFilter);
      noteFilter.connect(gOsc);
      gOsc.connect(noteBus);
      osc.start(t);
      osc.stop(t + dur + 0.06);
      stopList.push(osc);
    }

    noteBus.connect(env);
    env.connect(lpf);
    sub.start(t);
    sub.stop(t + dur + 0.06);
    stopList.push(sub);
  }
}

/** 3. Juno / Supersaw Stereo Pad ที่ Filter Cutoff สวีปขึ้น-ลงตามท่อนเพลง */
export function scheduleModernPads(ctx, dest, padEvents, style, startOffset, playBaseTime, stopList) {
  const detunes = style === "supersaw" ? [-16, -7, 0, 7, 16] : [-9, -3, 0, 3, 9];
  const pans = [-0.75, -0.35, 0, 0.35, 0.75];

  for (const ev of padEvents) {
    if (ev.time + ev.dur < startOffset) continue;
    const t = playBaseTime + Math.max(0, ev.time - startOffset);
    const dur = Math.max(0.1, ev.dur - Math.max(0, startOffset - ev.time));

    const lpf = ctx.createBiquadFilter();
    lpf.type = "lowpass";
    lpf.Q.value = style === "supersaw" ? 1.8 : 1.0;
    lpf.frequency.setValueAtTime(ev.cutoffHz, t);
    if (ev.cutoffEndHz && ev.cutoffEndHz !== ev.cutoffHz) {
      lpf.frequency.exponentialRampToValueAtTime(ev.cutoffEndHz, t + dur);
    }

    const chordEnv = ctx.createGain();
    const peak = ev.vel * 0.19;
    chordEnv.gain.setValueAtTime(0.0001, t);
    chordEnv.gain.linearRampToValueAtTime(peak, t + 0.14);
    chordEnv.gain.setValueAtTime(peak * 0.9, t + Math.max(0.16, dur - 0.12));
    chordEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
    lpf.connect(chordEnv);
    chordEnv.connect(dest);

    for (const midi of ev.midis) {
      const baseHz = m2f(midi);
      for (let d = 0; d < detunes.length; d++) {
        const osc = ctx.createOscillator();
        osc.type = style === "warmAir" && d % 2 === 0 ? "triangle" : "sawtooth";
        osc.frequency.setValueAtTime(baseHz, t);
        osc.detune.setValueAtTime(detunes[d], t);
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(pans[d], t);
        const g = ctx.createGain();
        g.gain.value = 1 / detunes.length / Math.max(1, ev.midis.length * 0.65);
        osc.connect(g);
        g.connect(pan);
        pan.connect(lpf);
        osc.start(t);
        osc.stop(t + dur + 0.1);
        stopList.push(osc);
      }
    }
  }
}

/** 4. Lead สมัยใหม่: 3-Formant Vocal Lead พร้อม Natural Vibrato + Breathy Air + Double-Track Micro-Detune */
export function scheduleModernLead(ctx, dest, leadEvents, style, bpm, startOffset, playBaseTime, stopList) {
  const bufs = getDrumBuffers(ctx);
  const dry = ctx.createGain();
  dry.gain.value = 0.88;
  dry.connect(dest);

  const delayL = ctx.createDelay(1.0);
  const delayR = ctx.createDelay(1.0);
  const stepSec = 60 / bpm;
  delayL.delayTime.value = Math.min(0.8, stepSec * 0.75);
  delayR.delayTime.value = Math.min(0.8, stepSec * 0.5);
  const fbL = ctx.createGain();
  fbL.gain.value = 0.28;
  const fbR = ctx.createGain();
  fbR.gain.value = 0.25;
  const wetLp = ctx.createBiquadFilter();
  wetLp.type = "lowpass";
  wetLp.frequency.value = 3200;
  const merger = ctx.createChannelMerger(2);
  const wetGain = ctx.createGain();
  wetGain.gain.value = 0.24;

  delayL.connect(fbL);
  fbL.connect(delayR);
  delayR.connect(fbR);
  fbR.connect(delayL);
  delayL.connect(merger, 0, 0);
  delayR.connect(merger, 0, 1);
  merger.connect(wetLp);
  wetLp.connect(wetGain);
  wetGain.connect(dest);

  // 3-Formant filter bank (F1, F2, F3)
  const FORMANT = {
    a: [730, 1180, 2650],
    e: [480, 1920, 2580],
    o: [450, 860, 2450],
    u: [330, 760, 2320],
  };

  for (const ev of leadEvents) {
    if (ev.time + ev.dur < startOffset) continue;
    const t = playBaseTime + Math.max(0, ev.time - startOffset);
    const dur = Math.max(0.05, ev.dur - Math.max(0, startOffset - ev.time));
    const hz = m2f(ev.midi);

    const noteOut = ctx.createGain();
    noteOut.connect(dry);
    noteOut.connect(delayL);

    if (style === "vocalFormant") {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = "sawtooth";
      osc2.type = "sawtooth";
      const startHz = ev.slideFrom ? m2f(ev.slideFrom) : hz * 0.96;
      osc1.frequency.setValueAtTime(startHz, t);
      osc1.frequency.exponentialRampToValueAtTime(hz, t + 0.055);
      osc2.frequency.setValueAtTime(startHz, t);
      osc2.frequency.exponentialRampToValueAtTime(hz, t + 0.055);
      osc1.detune.value = -5;
      osc2.detune.value = 7;

      // Delayed natural vibrato LFO (5.4 Hz, fades in after 160 ms)
      if (dur > 0.24) {
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 5.4;
        lfoGain.gain.setValueAtTime(0, t);
        lfoGain.gain.linearRampToValueAtTime(0, t + Math.min(0.16, dur * 0.3));
        lfoGain.gain.linearRampToValueAtTime(14, t + Math.min(0.45, dur * 0.75));
        lfo.connect(lfoGain);
        lfoGain.connect(osc1.detune);
        lfoGain.connect(osc2.detune);
        lfo.start(t);
        lfo.stop(t + dur + 0.08);
        stopList.push(lfo);
      }

      const [f1, f2, f3] = FORMANT[ev.vowel || "a"] || FORMANT.a;
      const mixIn = ctx.createGain();
      osc1.connect(mixIn);
      osc2.connect(mixIn);

      const env = ctx.createGain();
      const amp = ev.vel * 0.48;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(amp, t + 0.025);
      env.gain.setValueAtTime(amp * 0.85, t + Math.max(0.03, dur - 0.04));
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);

      const mkBp = (freq, Q, gVal) => {
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(freq, t);
        bp.Q.value = Q;
        const g = ctx.createGain();
        g.gain.value = gVal;
        mixIn.connect(bp);
        bp.connect(g);
        g.connect(env);
      };
      mkBp(f1, 4.2, 0.62);
      mkBp(f2, 5.5, 0.42);
      mkBp(f3, 6.5, 0.18);

      // Subtle breathy air noise burst on attack
      const breath = ctx.createBufferSource();
      breath.buffer = bufs.pink;
      const bHp = ctx.createBiquadFilter();
      bHp.type = "bandpass";
      bHp.frequency.setValueAtTime(2800, t);
      bHp.Q.value = 1.2;
      const bEnv = ctx.createGain();
      bEnv.gain.setValueAtTime(ev.vel * 0.085, t);
      bEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
      breath.connect(bHp);
      bHp.connect(bEnv);
      bEnv.connect(noteOut);
      breath.start(t, (ev.time * 0.17) % 0.8, 0.08);

      env.connect(noteOut);
      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + dur + 0.07);
      osc2.stop(t + dur + 0.07);
      stopList.push(osc1, osc2, breath);
    } else if (style === "glassPluck") {
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      car.type = "sine";
      mod.type = "triangle";
      car.frequency.setValueAtTime(hz, t);
      mod.frequency.setValueAtTime(hz * 2.0, t);
      modGain.gain.setValueAtTime(hz * 1.8, t);
      modGain.gain.exponentialRampToValueAtTime(1, t + Math.min(0.25, dur));

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(ev.vel * 0.34, t + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.18, dur));

      mod.connect(modGain);
      modGain.connect(car.frequency);
      car.connect(env);
      env.connect(noteOut);
      car.start(t);
      mod.start(t);
      car.stop(t + Math.max(0.22, dur + 0.02));
      mod.stop(t + Math.max(0.22, dur + 0.02));
      stopList.push(car, mod);
    } else {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = "sawtooth";
      osc1.detune.value = -9;
      osc2.type = "sawtooth";
      osc2.detune.value = 9;
      osc1.frequency.setValueAtTime(hz * 0.97, t);
      osc1.frequency.exponentialRampToValueAtTime(hz, t + 0.035);
      osc2.frequency.setValueAtTime(hz * 0.97, t);
      osc2.frequency.exponentialRampToValueAtTime(hz, t + 0.035);

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(5200, t);
      lp.frequency.exponentialRampToValueAtTime(2200, t + dur);

      const env = ctx.createGain();
      const amp = ev.vel * 0.24;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(amp, t + 0.014);
      env.gain.setValueAtTime(amp * 0.85, t + Math.max(0.02, dur - 0.04));
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);

      osc1.connect(lp);
      osc2.connect(lp);
      lp.connect(env);
      env.connect(noteOut);
      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + dur + 0.07);
      osc2.stop(t + dur + 0.07);
      stopList.push(osc1, osc2);
    }
  }
}

/** 5. 3D Orbiting Ear-Candy Arp */
export function scheduleModernArp(ctx, dest, arpNotes, startOffset, playBaseTime, stopList, spatialNode = null) {
  for (const n of arpNotes) {
    if (n.time + n.dur < startOffset) continue;
    const t = playBaseTime + Math.max(0, n.time - startOffset);
    const dur = Math.max(0.05, n.dur - Math.max(0, startOffset - n.time));
    const hz = m2f(n.midi);

    if (spatialNode && typeof n.angleRad === "number") {
      const radius = 2.2;
      spatialNode.positionX.setValueAtTime(Math.sin(n.angleRad) * radius, t);
      spatialNode.positionZ.setValueAtTime(-Math.cos(n.angleRad) * radius, t);
      spatialNode.positionY.setValueAtTime(0.6 + Math.sin(n.angleRad * 2) * 0.6, t);
    }

    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(hz, t);

    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(Math.sin(n.angleRad || 0) * 0.85, t);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(n.vel * 0.2, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);

    osc.connect(pan);
    pan.connect(env);
    env.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.1);
    stopList.push(osc);
  }
}

/** 6. Transition FX 2026: Filtered Noise Risers, Reverse Cymbal Swells, Sub-Drop Impacts */
export function scheduleTransitions(ctx, dest, fxEvents, startOffset, playBaseTime, stopList) {
  const pinkBuf = makeNoiseBuffer(ctx, 4.5, true, 5150);
  const whiteBuf = makeNoiseBuffer(ctx, 2.5, false, 6161);

  for (const f of fxEvents) {
    if (f.time + f.dur < startOffset) continue;
    const t = playBaseTime + Math.max(0, f.time - startOffset);
    const dur = Math.max(0.1, f.dur - Math.max(0, startOffset - f.time));

    if (f.type === "riser") {
      const nz = ctx.createBufferSource();
      nz.buffer = pinkBuf;
      nz.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = 2.6;
      bp.frequency.setValueAtTime(280, t);
      bp.frequency.exponentialRampToValueAtTime(9000, t + dur);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.28 * f.intensity, t + dur * 0.96);
      env.gain.linearRampToValueAtTime(0.0001, t + dur);

      nz.connect(bp);
      bp.connect(env);
      env.connect(dest);
      nz.start(t);
      nz.stop(t + dur + 0.02);
      stopList.push(nz);
    } else if (f.type === "reverseCrash") {
      const nz = ctx.createBufferSource();
      nz.buffer = whiteBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(3800, t);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.22 * f.intensity, t + dur * 0.94);
      env.gain.linearRampToValueAtTime(0.0001, t + dur);
      nz.connect(hp);
      hp.connect(env);
      env.connect(dest);
      nz.start(t, 0, dur + 0.02);
      stopList.push(nz);
    } else if (f.type === "subDrop") {
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(92, t);
      sub.frequency.exponentialRampToValueAtTime(30, t + Math.min(1.8, dur));
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.45 * f.intensity, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      sub.connect(env);
      env.connect(dest);
      sub.start(t);
      sub.stop(t + dur + 0.05);
      stopList.push(sub);
    } else if (f.type === "impact") {
      const nz = ctx.createBufferSource();
      nz.buffer = pinkBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(4200, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + Math.min(2.2, dur));
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.32 * f.intensity, t);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      nz.connect(lp);
      lp.connect(env);
      env.connect(dest);
      nz.start(t, 0, dur + 0.02);
      stopList.push(nz);
    }
  }
}

/** ---------- Real-Time Interactive Live Triggers (Pads / Piano Roll / Smart Chords) ---------- */
export function triggerLiveDrum(ctx, dest, type, vel = 0.85, drumStyle = "rnb2026") {
  const bufs = getDrumBuffers(ctx);
  scheduleSingleDrum(ctx, dest, bufs, type, ctx.currentTime + 0.005, vel, 0, Math.random(), drumStyle, null);
}

export function triggerLiveNote(ctx, dest, midi, style = "glassPluck", dur = 0.42, vel = 0.72) {
  const t = ctx.currentTime + 0.005;
  const hz = m2f(midi);
  const osc = ctx.createOscillator();
  osc.type = style === "vocalFormant" ? "sawtooth" : style === "supersawLead" ? "sawtooth" : "triangle";
  osc.frequency.setValueAtTime(hz, t);
  const lp = ctx.createBiquadFilter();
  lp.type = style === "vocalFormant" ? "bandpass" : "lowpass";
  lp.frequency.setValueAtTime(style === "vocalFormant" ? 950 : 3200, t);
  lp.Q.value = style === "vocalFormant" ? 2.5 : 1.0;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(vel * 0.28, t + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(lp);
  lp.connect(env);
  env.connect(dest);
  osc.start(t);
  osc.stop(t + dur + 0.04);
}

export function triggerLiveChord(ctx, dest, midis = [], dur = 0.95, vel = 0.55) {
  const t = ctx.currentTime + 0.005;
  const lpf = ctx.createBiquadFilter();
  lpf.type = "lowpass";
  lpf.frequency.setValueAtTime(2200, t);
  lpf.frequency.exponentialRampToValueAtTime(1100, t + dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(vel * 0.24, t + 0.035);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.12);
  lpf.connect(env);
  env.connect(dest);

  for (let i = 0; i < midis.length; i++) {
    const osc = ctx.createOscillator();
    osc.type = i === 0 ? "triangle" : "sawtooth";
    osc.frequency.setValueAtTime(m2f(midis[i]), t);
    osc.detune.value = (i - midis.length / 2) * 5;
    const g = ctx.createGain();
    g.gain.value = 1 / Math.max(1, midis.length);
    osc.connect(g);
    g.connect(lpf);
    osc.start(t);
    osc.stop(t + dur + 0.14);
  }
}

/** ---------- Performance FX Automation (Tape Stop / Beat Repeat / Glitch) ---------- */
export function schedulePerformanceFx(ctx, musicFilter, musicGateGain, fxDest, fxEvents, bpm, startOffset, playBaseTime, stopList) {
  if (!Array.isArray(fxEvents) || !fxEvents.length) return;
  const spBeat = 60 / Math.max(50, bpm || 120);
  const bufs = getDrumBuffers(ctx);

  for (const ev of fxEvents) {
    if (ev.time + (ev.dur || spBeat) < startOffset) continue;
    const t0 = playBaseTime + Math.max(0, ev.time - startOffset);
    const dur = Math.max(0.15, ev.dur || spBeat);
    const tEnd = t0 + dur;

    if (ev.type === "tapeStop") {
      // Dramatic vinyl/tape slowdown sweep + power-down pitch brake + crisp return
      if (musicFilter) {
        musicFilter.frequency.setValueAtTime(18000, t0);
        musicFilter.frequency.exponentialRampToValueAtTime(140, tEnd - 0.03);
        musicFilter.frequency.setValueAtTime(18000, tEnd + 0.01);
      }
      if (musicGateGain) {
        musicGateGain.gain.setValueAtTime(1.0, t0);
        musicGateGain.gain.linearRampToValueAtTime(0.08, tEnd - 0.02);
        musicGateGain.gain.linearRampToValueAtTime(1.0, tEnd + 0.02);
      }
      if (fxDest) {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(320, t0);
        osc.frequency.exponentialRampToValueAtTime(28, tEnd - 0.02);
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(1600, t0);
        lp.frequency.exponentialRampToValueAtTime(120, tEnd);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.24, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, tEnd);
        osc.connect(lp); lp.connect(g); g.connect(fxDest);
        osc.start(t0); osc.stop(tEnd + 0.02);
        stopList.push(osc);
      }
    } else if (ev.type === "beatRepeat") {
      // Rhythmic 1/16th Beat Repeat stutter gate + resonant bandpass sweep
      const step = spBeat / 4;
      const count = Math.max(2, Math.floor(dur / step));
      if (musicGateGain) {
        for (let i = 0; i < count; i++) {
          const st = t0 + i * step;
          musicGateGain.gain.setValueAtTime(1.0, st);
          musicGateGain.gain.setValueAtTime(0.12, st + step * 0.52);
        }
        musicGateGain.gain.setValueAtTime(1.0, tEnd + 0.01);
      }
      if (musicFilter) {
        musicFilter.frequency.setValueAtTime(2400, t0);
        musicFilter.frequency.exponentialRampToValueAtTime(8500, tEnd);
        musicFilter.frequency.setValueAtTime(18000, tEnd + 0.01);
      }
    } else if (ev.type === "glitch") {
      // Digital micro-stutter chop + metallic FM burst
      const slice = spBeat / 8;
      const count = Math.max(4, Math.floor(dur / slice));
      if (musicGateGain) {
        for (let i = 0; i < count; i++) {
          const st = t0 + i * slice;
          musicGateGain.gain.setValueAtTime(i % 2 === 0 ? 1.0 : 0.05, st);
        }
        musicGateGain.gain.setValueAtTime(1.0, tEnd + 0.01);
      }
      if (fxDest) {
        const nz = ctx.createBufferSource();
        nz.buffer = bufs.hat808;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(1800, t0);
        bp.frequency.linearRampToValueAtTime(6400, tEnd);
        bp.Q.value = 4.5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.18, t0);
        g.gain.exponentialRampToValueAtTime(0.001, tEnd);
        nz.connect(bp); bp.connect(g); g.connect(fxDest);
        nz.start(t0, 0, Math.min(0.62, dur));
        stopList.push(nz);
      }
    }
  }
}
