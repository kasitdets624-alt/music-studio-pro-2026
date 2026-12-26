// ทฤษฎีดนตรีสำหรับตัวแต่งเพลงจริง: สเกล คอร์ด voice-leading และการจัดนิ้วกีตาร์/เปียโน

export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  pentaMajor: [0, 2, 4, 7, 9],
  pentaMinor: [0, 3, 5, 7, 10],
};

export const CHORD_INTERVALS = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  "7sus4": [0, 5, 7, 10],
  m7b5: [0, 3, 6, 10],
  add9: [0, 4, 7, 14],
  min9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  dom9: [0, 4, 7, 10, 14],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
};

/** สร้างออบเจ็กต์คอร์ดจากเลขดีกรี/offset เทียบกับ keyRoot (0..11) */
export function resolveChord(keyRoot, spec) {
  const rootPc = ((keyRoot + spec.deg) % 12 + 12) % 12;
  const bassPc = spec.bassDeg !== undefined ? ((keyRoot + spec.bassDeg) % 12 + 12) % 12 : rootPc;
  const intervals = CHORD_INTERVALS[spec.q] || CHORD_INTERVALS.maj;
  const pcs = intervals.map((i) => (rootPc + i) % 12);
  const symbol = `${NOTE_NAMES[rootPc]}${spec.q === "maj" ? "" : spec.q}${bassPc !== rootPc ? "/" + NOTE_NAMES[bassPc] : ""}`;
  return { rootPc, bassPc, intervals, pcs, quality: spec.q, symbol };
}

/** หาตัวโน้ต MIDI ในคอร์ดทั้งหมดในช่วง [lo, hi] */
export function chordMidiCandidates(pcs, lo, hi) {
  const out = [];
  for (let m = lo; m <= hi; m++) {
    if (pcs.includes(m % 12)) out.push(m);
  }
  return out;
}

/**
 * Voice-leading: เลือก voicing จำนวน count โน้ตที่ขยับจาก prevVoicing น้อยที่สุด
 * ให้คอร์ดเปียโน/สตริงส์ไหลต่อเนื่องไม่กระโดด
 */
export function voiceLeadChord(prevVoicing, pcs, { center = 64, lo = 48, hi = 84, count = 4 } = {}) {
  const uniq = [...new Set(pcs)];
  // เลือกเอาตัวสำคัญ (root, 3rd, 5th/7th/9th) แต่ตัด root ได้ถ้ามีโน้ต 4+ ตัว เพื่อเปิดทางให้เบส
  const targetCount = Math.max(3, Math.min(count, uniq.length + 1));

  // สร้างรูปจัดวางมาตรฐานเหนือโน้ตฐานต่าง ๆ รอบ center
  const baseCandidates = [];
  for (let startPcIdx = 0; startPcIdx < uniq.length; startPcIdx++) {
    for (let oct = 2; oct <= 6; oct++) {
      const firstPc = uniq[startPcIdx];
      let first = oct * 12 + firstPc;
      if (first < lo || first > hi - 10) continue;
      const notes = [first];
      let cur = first;
      for (let k = 1; k < targetCount; k++) {
        const nextPc = uniq[(startPcIdx + k) % uniq.length];
        let cand = cur + ((nextPc - (cur % 12) + 12) % 12);
        if (cand <= cur) cand += 12;
        if (k === 1 && cand - cur > 7) {
          // กางมือขวาพอดี 3-7 semitones
        }
        if (cand <= hi) notes.push(cand);
        cur = cand;
      }
      if (notes.length >= 3) {
        const mean = notes.reduce((a, b) => a + b, 0) / notes.length;
        if (Math.abs(mean - center) <= 10) baseCandidates.push(notes);
      }
    }
  }

  if (baseCandidates.length === 0) {
    return uniq.slice(0, 3).map((pc, idx) => Math.max(lo, Math.min(hi, 60 + pc + (idx > 0 && pc < uniq[0] ? 12 : 0))));
  }

  let best = baseCandidates[0];
  let bestScore = Infinity;
  for (const cand of baseCandidates) {
    const mean = cand.reduce((a, b) => a + b, 0) / cand.length;
    let score = Math.abs(mean - center) * 1.6;
    if (prevVoicing && prevVoicing.length) {
      const len = Math.min(cand.length, prevVoicing.length);
      let move = 0;
      for (let i = 0; i < len; i++) move += Math.abs(cand[i] - prevVoicing[i]);
      score += move;
      // หลีกเลี่ยงซ้ำรูปเดิมเป๊ะถ้าคนละคอร์ด
      if (move === 0) score += 2.5;
    }
    // ชอบเสียงบนสุดไม่เกิน F5 และล่างสุดไม่ต่ำเกิน C3
    if (cand[cand.length - 1] > 79) score += 4;
    if (cand[0] < 52) score += 3;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

/** สร้าง voicing 5–6 สายจริงสำหรับกีตาร์ (40=E2 ถึง 76=E5) */
export function guitarVoicing(chord) {
  const openStrings = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
  const pcs = chord.pcs;
  const bassPc = chord.bassPc;
  // หาสายต่ำสุด (สาย 6 หรือ 5) ที่เล่น bassPc หรือ rootPc
  let startString = 0;
  let rootFret = (bassPc - (openStrings[0] % 12) + 12) % 12;
  if (rootFret > 7) {
    const fret5 = (bassPc - (openStrings[1] % 12) + 12) % 12;
    if (fret5 <= 8) {
      startString = 1;
      rootFret = fret5;
    }
  }
  const bassMidi = openStrings[startString] + rootFret;
  const zoneCenter = Math.max(2, Math.min(7, rootFret));
  const voicing = [bassMidi];
  for (let s = startString + 1; s < 6; s++) {
    let bestMidi = null;
    let bestDist = Infinity;
    for (let fret = 0; fret <= 11; fret++) {
      const midi = openStrings[s] + fret;
      if (pcs.includes(midi % 12) && midi > voicing[voicing.length - 1]) {
        const dist = fret === 0 ? 1.5 : Math.abs(fret - zoneCenter);
        if (dist < bestDist) {
          bestDist = dist;
          bestMidi = midi;
        }
      }
    }
    if (bestMidi !== null) voicing.push(bestMidi);
  }
  return voicing;
}

/** หาโน้ตสเกลทั้งหมดในช่วง [lo, hi] */
export function scaleNotesInRange(keyRoot, scaleName, lo, hi) {
  const steps = SCALES[scaleName] || SCALES.major;
  const pcs = new Set(steps.map((s) => (keyRoot + s) % 12));
  const out = [];
  for (let m = lo; m <= hi; m++) {
    if (pcs.has(m % 12)) out.push(m);
  }
  return out;
}

/** ปรับตำแหน่งและน้ำหนักให้เหมือนคนเล่นจริง (ไม่แข็งเป็นหุ่นยนต์) */
export const clampMidi = (n, lo = 0, hi = 127) => Math.max(lo, Math.min(hi, Math.round(n)));
export const clampTick = (t) => Math.max(0, Math.round(t));
export const humanVel = (base, spread, rng) => Math.max(18, Math.min(127, Math.round(base + (rng() * 2 - 1) * spread)));
export const humanTick = (tick, spreadTicks, rng) => Math.max(0, Math.round(tick + (rng() * 2 - 1) * spreadTicks));
