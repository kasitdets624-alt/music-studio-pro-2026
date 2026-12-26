// ตัวแต่งเพลง 2026 (Hybrid Event Score + 3 Real SF3 Stems: Keys, Guitar, Strings/Choir + 4-Bar Call-and-Response Phrasing)
// 48 ห้อง · Intro (4) -> Verse 1 (8) -> Pre 1 (4) -> Chorus 1 (8) -> Verse 2 (8) -> Bridge (4) -> Chorus 2 (8) -> Outro (4)

import { GENRES_2026 } from "./genres-2026.js";
import { PPQ, TrackBuilder, buildMidiFile } from "./midi-writer.js";
import {
  NOTE_NAMES,
  clampMidi,
  guitarVoicing,
  humanTick,
  humanVel,
  mulberry32,
  resolveChord,
  scaleNotesInRange,
  voiceLeadChord,
} from "./theory.js";

const BAR = PPQ * 4;
const BEAT = PPQ;
const S16 = PPQ / 4;

export const SECTIONS_2026 = [
  { id: "intro", label: "Intro", fullLabel: "Intro (เกริ่น 3D)", progKey: "intro", bars: 4, energy: 0.42, cutoffHz: 780, width: 0.85, color: "#64748b" },
  { id: "verse1", label: "Verse 1", fullLabel: "Verse 1 (เล่าเรื่อง)", progKey: "verse", bars: 8, energy: 0.64, cutoffHz: 1550, width: 0.96, color: "#3b82f6" },
  { id: "pre1", label: "Pre-Chorus", fullLabel: "Pre-Chorus (ไต่ระดับ)", progKey: "pre", bars: 4, energy: 0.80, cutoffHz: 3500, width: 1.08, color: "#8b5cf6" },
  { id: "chorus1", label: "Chorus 1", fullLabel: "Chorus 1 (ฮุก 3D)", progKey: "chorus", bars: 8, energy: 0.96, cutoffHz: 7200, width: 1.32, color: "#f97316" },
  { id: "verse2", label: "Verse 2", fullLabel: "Verse 2 (เข้มข้นขึ้น)", progKey: "verse", bars: 8, energy: 0.72, cutoffHz: 2200, width: 1.02, color: "#0ea5e9" },
  { id: "bridge", label: "Bridge", fullLabel: "Bridge (พักอารมณ์)", progKey: "bridge", bars: 4, energy: 0.56, cutoffHz: 2600, width: 1.18, color: "#ec4899" },
  { id: "chorus2", label: "Final Chorus", fullLabel: "Final Chorus (ระเบิดสุด)", progKey: "chorus", bars: 8, energy: 1.0, cutoffHz: 9200, width: 1.40, color: "#ef4444" },
  { id: "outro", label: "Outro", fullLabel: "Outro (จบอวกาศ)", progKey: "intro", bars: 4, energy: 0.36, cutoffHz: 950, width: 1.12, color: "#64748b" },
];

export function parsePrompt2026(prompt = "") {
  const p = String(prompt).toLowerCase().trim();
  let genreId = "modern-rnb-2026";
  if (/t-?pop|ทีป๊อป|ไทยป๊อป|city\s*pop|ซิตี้ป๊อป/.test(p)) genreId = "tpop-modern-2026";
  else if (/garage|การาจ|2-?step|house|เฮาส์|ดีพเฮาส์/.test(p)) genreId = "uk-garage-2026";
  else if (/แทร็ป|trap|808|ฮิปฮอป|hiphop|แร็ป/.test(p)) genreId = "dark-trap-2026";
  else if (/afro|แอฟโฟร|ทรอปิค|tropical|เด้ง|ซัมเมอร์|ทะเล/.test(p)) genreId = "afro-pop-2026";
  else if (/synth|ซินธ์|electro|edm|แดนซ์|cyber|อนาคต/.test(p)) genreId = "cyber-synthpop-2026";
  else if (/โลไฟ|lofi|lo-fi|ชิล|chill|ฝน|กาแฟ|sleep/.test(p)) genreId = "lofi-chillhop-2026";
  else if (/atmos|อลัง|cinematic|ซินีมาติก|หนัง|ยิ่งใหญ่|epic|ร็อก|rock/.test(p)) genreId = "cinematic-atmos-2026";
  else if (/rnb|r&b|อาร์แอนด์บี|รัก|ซึ้ง|ป๊อป/.test(p)) genreId = "modern-rnb-2026";

  const bpmMatch = p.match(/(\d{2,3})\s*bpm/);
  const bpmOverride = bpmMatch ? Math.max(60, Math.min(180, Number(bpmMatch[1]))) : null;

  const moods = [];
  if (/อบอุ่น|ละมุน|warm|ซึ้ง|รัก/.test(p)) moods.push("warm");
  if (/ดาร์ก|หม่น|ลึกลับ|dark|sad|เศร้า/.test(p)) moods.push("dark");
  if (/มันส์|สนุก|แรง|energetic|hype|ปาร์ตี้/.test(p)) moods.push("energetic");
  if (/ชิล|สบาย|ผ่อนคลาย|chill|soft/.test(p)) moods.push("chill");
  if (/กว้าง|อลัง|อวกาศ|atmos|wide|epic/.test(p)) moods.push("atmos");

  const noLead = /ไม่มีลีด|ไม่มีเมโลดี้|ดนตรีล้วน|instrumental|no\s*lead|karaoke|backing\s*track/.test(p);
  const noArp = /ไม่มี\s*arp|no\s*arp/.test(p);
  if (noLead && !moods.includes("instrumental")) moods.push("instrumental");

  return { genreId, bpmOverride, moods, noLead, noArp };
}

function hashText(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const ticksToSec = (ticks, bpm) => (ticks / PPQ) * (60 / bpm);

function swingTicks(tickInBar, swing) {
  if (!swing) return 0;
  const sub = tickInBar / (BEAT / 2);
  if (Math.abs(sub - Math.round(sub)) < 1e-6 && Math.round(sub) % 2 === 1) {
    return Math.round(swing * (BEAT / 4));
  }
  return 0;
}

/** สร้างลายทำนอง 4 ห้องแบบ Call-and-Response (A - A' - B - C) ที่มีจังหวะเว้นหายใจจริง ไม่วน 1 ห้องซ้ำ */
function buildFourBarPhrases(rng, isChorus, isBridge) {
  if (isBridge) {
    return [
      [{ b: 0.0, s: 2, d: 2.2, ct: true, acc: true }],
      [{ b: 0.5, s: 3, d: 1.4, ct: true }, { b: 2.25, s: 1, d: 1.3 }],
      [{ b: 0.0, s: 4, d: 1.8, ct: true, acc: true }, { b: 2.5, s: 2, d: 1.1 }],
      [{ b: 0.5, s: 3, d: 2.0, ct: true }],
    ];
  }
  const shift = () => (rng() < 0.55 ? (rng() < 0.5 ? 1 : -1) : 0);
  if (isChorus) {
    // A: Hook Statement | A': Hook Response | B: Soaring Peak | C: Resolution + Rest
    return [
      [
        { b: 0.0, s: 3 + shift(), d: 0.72, ct: true, acc: true },
        { b: 0.75, s: 4, d: 0.68 },
        { b: 1.5, s: 5, d: 1.35, ct: true, acc: true },
        { b: 3.0, s: 4, d: 0.5 },
      ],
      [
        { b: 0.0, s: 3, d: 0.72, ct: true, acc: true },
        { b: 0.75, s: 5, d: 0.65 },
        { b: 1.5, s: 6, d: 0.95, ct: true, acc: true },
        { b: 2.75, s: 5, d: 0.95, ct: true },
      ],
      [
        { b: 0.0, s: 7, d: 1.1, ct: true, acc: true },
        { b: 1.25, s: 5, d: 0.6 },
        { b: 2.0, s: 6, d: 0.75, ct: true },
        { b: 2.75, s: 4, d: 0.75 },
        { b: 3.5, s: 5, d: 0.45 },
      ],
      [
        { b: 0.0, s: 4, d: 0.8, ct: true },
        { b: 1.0, s: 3, d: 1.9, ct: true, acc: true },
        // เว้นหายใจท้ายวลี 1 จังหวะ
      ],
    ];
  }
  // Verse: A - A' - B - C แบบพูดคุยมีช่องว่างหายใจ
  return [
    [
      { b: 0.0, s: 1 + shift(), d: 0.72, ct: true },
      { b: 0.75, s: 2, d: 0.68 },
      { b: 1.5, s: 3, d: 1.15, ct: true, acc: true },
    ],
    [
      { b: 0.5, s: 2, d: 0.65 },
      { b: 1.25, s: 3 + shift(), d: 0.72, ct: true },
      { b: 2.25, s: 1, d: 1.1, ct: true },
    ],
    [
      { b: 0.0, s: 2, d: 0.65, ct: true },
      { b: 0.75, s: 4, d: 0.7, acc: true },
      { b: 1.5, s: 3, d: 0.65 },
      { b: 2.5, s: 2, d: 0.9, ct: true },
    ],
    [
      { b: 0.5, s: 1, d: 0.72, ct: true },
      { b: 1.5, s: 0, d: 1.5, ct: true },
      { b: 3.5, s: 2, d: 0.45 }, // pickup เข้าห้องถัดไป
    ],
  ];
}

export function compose2026Song({ prompt = "", genreId = null, keyRoot = null, bpm = null, seed = null, overrides = {} } = {}) {
  const parsed = parsePrompt2026(prompt);
  const gid = genreId && GENRES_2026[genreId] ? genreId : parsed.genreId;
  const genre = GENRES_2026[gid] || GENRES_2026["modern-rnb-2026"];

  const actualSeed = Number.isFinite(seed) && seed > 0 ? Math.floor(seed) : ((hashText(prompt + gid) % 89999) + 10000);
  const drumSeed = Number.isFinite(overrides.drumSeed) ? overrides.drumSeed : actualSeed + 101;
  const leadSeed = Number.isFinite(overrides.leadSeed) ? overrides.leadSeed : actualSeed + 211;
  const chordSeed = Number.isFinite(overrides.chordSeed) ? overrides.chordSeed : actualSeed + 307;

  const rngChord = mulberry32(chordSeed);
  const rngLead = mulberry32(leadSeed);
  const rngDrum = mulberry32(drumSeed);

  const moods = Array.isArray(overrides.moods) ? overrides.moods : parsed.moods;
  const noLead = overrides.noLead !== undefined ? Boolean(overrides.noLead) : parsed.noLead || moods.includes("instrumental");
  const noArp = overrides.noArp !== undefined ? Boolean(overrides.noArp) : parsed.noArp;

  const actualKey = Number.isInteger(keyRoot) ? ((keyRoot % 12) + 12) % 12 : genre.keyRoot;
  const actualBpm = Number.isFinite(bpm) ? Math.max(60, Math.min(180, Math.round(bpm))) : parsed.bpmOverride ?? genre.bpm;
  const keysProg = Number.isInteger(overrides.keysProg) ? overrides.keysProg : genre.keysProg;
  const guitarProg = Number.isInteger(overrides.guitarProg) ? overrides.guitarProg : genre.guitarProg;
  const stringsProg = Number.isInteger(overrides.stringsProg) ? overrides.stringsProg : (genre.stringsProg ?? 48);

  const secPerBar = (60 / actualBpm) * 4;
  const spBeat = 60 / actualBpm;
  const energyBoost = moods.includes("energetic") ? 0.08 : moods.includes("chill") ? -0.1 : 0;

  // 3 สเต็มเครื่องดนตรีจริง (SF3 @ 48 kHz)
  const tbKeysOnly = new TrackBuilder(0, "Keys Acoustic", keysProg, { volume: 112, pan: 64, reverb: 12, chorus: 6 });
  const tbGtrOnly = new TrackBuilder(1, "Guitar Acoustic", guitarProg, { volume: 112, pan: 64, reverb: 12, chorus: 6 });
  const tbStrOnly = new TrackBuilder(2, "Strings & Choir", stringsProg, { volume: 96, pan: 64, reverb: 18, chorus: 12 });

  // สำหรับส่งออก .MID รวมทั้งเพลง
  const tbMidKeys = new TrackBuilder(0, "Keys", keysProg, { volume: 100, pan: 46, reverb: 42, chorus: 12 });
  const tbMidGtr = new TrackBuilder(1, "Guitar", guitarProg, { volume: 92, pan: 84, reverb: 38, chorus: 10 });
  const tbMidStr = new TrackBuilder(2, "Strings", stringsProg, { volume: 78, pan: 64, reverb: 58, chorus: 14 });
  const tbMidBass = new TrackBuilder(3, "Bass 808/Sub", 38, { volume: 110, pan: 64, reverb: 4 });
  const tbMidLead = new TrackBuilder(4, "Lead", 81, { volume: 102, pan: 64, reverb: 48 });
  const tbMidPads = new TrackBuilder(5, "Pads", 89, { volume: 78, pan: 64, reverb: 68 });
  const tbMidDrums = new TrackBuilder(9, "Drums", 25, { volume: 110, pan: 64, reverb: 24 });

  const drums = [];
  const kickTimes = [];
  const bass = [];
  const pads = [];
  const lead = [];
  const arp = [];
  const fx = [];
  const sectionsMeta = [];
  const chordTimeline = [];
  const markers = [];

  const scaleAll = scaleNotesInRange(actualKey, genre.scale, 56, 88);
  const vowels = moods.includes("warm") ? ["o", "a", "o", "u"] : ["a", "e", "o", "u"];
  const versePhrases = buildFourBarPhrases(rngLead, false, false);
  const chorusPhrases = buildFourBarPhrases(rngLead, true, false);
  const bridgePhrases = buildFourBarPhrases(rngLead, false, true);

  let barCursor = 0;
  let prevRh = null;
  let prevPadVo = null;
  let prevStrVo = null;
  let prevBassMidi = null;
  let prevLeadMidi = null;

  const barList = [];
  for (const sec of SECTIONS_2026) {
    const prog = genre.progressions[sec.progKey] || genre.progressions.verse;
    for (let b = 0; b < sec.bars; b++) {
      barList.push({ sec, barInSec: b, chord: resolveChord(actualKey, prog[b % prog.length]) });
    }
  }

  for (let idx = 0; idx < barList.length; idx++) {
    const { sec, barInSec, chord } = barList[idx];
    const nextChord = barList[Math.min(barList.length - 1, idx + 1)].chord;
    const barTick = barCursor * BAR;
    const barSec = barCursor * secPerBar;
    const isSecStart = barInSec === 0;
    const isTrans = barInSec === sec.bars - 1;
    const effEnergy = Math.max(0.28, Math.min(1.0, sec.energy + energyBoost));
    const darkMul = moods.includes("dark") ? 0.72 : moods.includes("atmos") ? 1.2 : 1.0;

    if (isSecStart) {
      markers.push({ tick: barTick, label: sec.fullLabel });
      sectionsMeta.push({
        id: sec.id,
        label: sec.fullLabel,
        shortLabel: sec.label,
        color: sec.color,
        startBar: barCursor,
        bars: sec.bars,
        startSec: +barSec.toFixed(3),
        endSec: +(barSec + sec.bars * secPerBar).toFixed(3),
        energy: effEnergy,
        cutoffHz: Math.round(sec.cutoffHz * darkMul),
        width: moods.includes("atmos") ? sec.width * 1.12 : sec.width,
      });

      if (sec.id.startsWith("chorus")) {
        fx.push({ type: "subDrop", time: barSec, dur: 1.9, intensity: effEnergy, angleRad: 0 });
        fx.push({ type: "impact", time: barSec, dur: 2.3, intensity: effEnergy, angleRad: 0.3 });
      } else if (sec.id === "bridge") {
        fx.push({ type: "impact", time: barSec, dur: 1.8, intensity: 0.52, angleRad: -0.4 });
      }
    }

    // Filtered Noise Riser + Reverse Crash สวีปเข้า Chorus
    if ((sec.id.startsWith("pre") || sec.id === "bridge" || sec.id === "intro") && barInSec === sec.bars - 2) {
      fx.push({ type: "riser", time: barSec, dur: secPerBar * 2.0, intensity: sec.id.startsWith("pre") || sec.id === "bridge" ? 0.92 : 0.6, angleRad: -0.8 });
    }
    if ((sec.id.startsWith("pre") || sec.id === "bridge" || sec.id === "intro") && isTrans) {
      fx.push({ type: "reverseCrash", time: barSec + secPerBar * 0.45, dur: secPerBar * 0.55, intensity: 0.88, angleRad: 0.9 });
    }

    chordTimeline.push({ bar: barCursor, startSec: +barSec.toFixed(3), symbol: chord.symbol, section: sec.fullLabel });

    // 1. Acoustic Keys Stem (SF3 Real Piano/Rhodes)
    const lhMidi = clampMidi(36 + chord.bassPc + (chord.bassPc < 5 ? 12 : 0), 38, 52);
    const rh = voiceLeadChord(prevRh, chord.pcs, { center: 64, lo: 53, hi: 80, count: 4 });
    prevRh = rh;
    const kv = Math.round(62 + effEnergy * 32);

    const addKeyNote = (p, t, d, v) => {
      tbKeysOnly.addNote(p, t, d, v);
      tbMidKeys.addNote(p, t, d, v);
    };
    tbKeysOnly.cc(barTick, 64, 127);
    tbKeysOnly.cc(barTick + BAR - 32, 64, 0);
    tbMidKeys.cc(barTick, 64, 127);
    tbMidKeys.cc(barTick + BAR - 32, 64, 0);

    addKeyNote(lhMidi, barTick + humanTick(0, 6, rngChord), BEAT * 3.6, humanVel(kv, 5, rngChord));
    if (sec.id === "bridge") {
      // Bridge: เปียโน/Rhodes กดคอร์ดกังวานช้าๆ เต็มพื้นที่
      rh.forEach((n, i) => addKeyNote(n, barTick + i * 28, BAR - 60, humanVel(kv - 4, 4, rngChord)));
    } else if (genre.drumStyle === "garage2026") {
      // UK Garage: Rhodes 9th Offbeat Chops!
      for (const cb of [0.5, 1.5, 2.75, 3.5]) {
        const t0 = barTick + cb * BEAT + swingTicks(cb * BEAT, genre.swing);
        rh.forEach((n, i) => addKeyNote(n, t0 + i * 8, BEAT * 0.42, humanVel(kv - (cb === 0.5 ? 0 : 8), 5, rngChord)));
      }
    } else if (effEnergy >= 0.72) {
      rh.forEach((n, i) => addKeyNote(n, barTick + i * 16, BEAT * 1.85, humanVel(kv - 2, 5, rngChord)));
      rh.forEach((n, i) => addKeyNote(n, barTick + BEAT * 2 + i * 16, BEAT * 1.85, humanVel(kv - 6, 5, rngChord)));
    } else {
      const seq = [0, 1, 2, 3, 2, 1, 3, 2];
      for (let i = 0; i < 8; i++) {
        const n = rh[seq[i] % rh.length];
        addKeyNote(n, barTick + i * (BEAT / 2) + swingTicks(i * (BEAT / 2), genre.swing), BEAT * 0.9, humanVel(kv - (i % 4 === 0 ? 0 : 14), 5, rngChord));
      }
    }

    // 2. Acoustic Guitar Stem (SF3 Real Guitar)
    if (sec.id !== "intro" || barInSec >= 2) {
      const gv = guitarVoicing(chord);
      const gvel = Math.round(56 + effEnergy * 30);
      const addGtr = (p, t, d, v) => {
        tbGtrOnly.addNote(p, t, d, v);
        tbMidGtr.addNote(p, t, d, v);
      };
      if (sec.id === "bridge") {
        gv.slice(0, 4).forEach((m, i) => addGtr(m, barTick + i * (BEAT * 0.5), BEAT * 2.2, humanVel(gvel - 8, 4, rngChord)));
      } else if (effEnergy < 0.76) {
        const ord = [0, 2, 3, 4, 3, 2, 4, 1];
        for (let i = 0; i < 8; i++) {
          const m = gv[ord[i] % gv.length];
          addGtr(m, barTick + i * (BEAT / 2) + swingTicks(i * (BEAT / 2), genre.swing), BEAT * 1.0, humanVel(gvel - (i % 4 === 0 ? 0 : 10), 5, rngChord));
        }
      } else {
        const hits = genre.bassStyle === "reeseRolling" ? [0, 1, 2, 3] : [0, 1.5, 2.5, 3];
        for (const hb of hits) {
          const t0 = barTick + hb * BEAT + swingTicks(hb * BEAT, genre.swing);
          gv.forEach((m, i) => addGtr(m, t0 + i * 18, BEAT * 0.68, humanVel(gvel - (hb === 0 ? 0 : 8), 5, rngChord)));
        }
      }
    }

    // 3. Real Strings / Choir Stem (SF3 3rd Stem: เล่นใน Pre, Chorus 1, Bridge, Chorus 2, Outro)
    const strVo = voiceLeadChord(prevStrVo, chord.pcs, { center: sec.id === "chorus2" ? 72 : 67, lo: 55, hi: 84, count: 4 });
    prevStrVo = strVo;
    if (["pre1", "chorus1", "bridge", "chorus2", "outro"].includes(sec.id) || (sec.id === "verse2" && barInSec >= 4)) {
      const sv = Math.round(48 + effEnergy * 42 + (sec.id === "chorus2" ? 10 : 0));
      const addStr = (p, t, d, v) => {
        tbStrOnly.addNote(p, t, d, v);
        tbMidStr.addNote(p, t, d, v);
      };
      strVo.forEach((m, i) => addStr(m, barTick + i * 14, BAR - 20, Math.min(118, humanVel(sv, 4, rngChord))));
      if (sec.id === "chorus2") {
        // Octave top shimmer string line
        addStr(Math.min(88, strVo[strVo.length - 1] + 12), barTick + 20, BAR - 40, Math.min(110, sv - 6));
      }
    }

    // 4. Modern Juno / Supersaw Pad (filter sweeps!)
    const padVo = voiceLeadChord(prevPadVo, chord.pcs, { center: 63, lo: 50, hi: 78, count: 4 });
    prevPadVo = padVo;
    if (effEnergy >= 0.38) {
      const rampCutoff = sec.id.startsWith("pre")
        ? sec.cutoffHz * darkMul + barInSec * 600
        : sec.cutoffHz * darkMul;
      pads.push({
        time: barSec,
        dur: secPerBar * 0.99,
        midis: padVo,
        vel: Math.min(1, 0.36 + effEnergy * 0.48),
        cutoffHz: Math.max(300, Math.round(rampCutoff)),
        cutoffEndHz: sec.id.startsWith("pre") ? Math.round(rampCutoff + 650) : Math.max(300, Math.round(rampCutoff)),
      });
      for (const m of padVo) tbMidPads.addNote(m, barTick, BAR - 40, Math.round(50 + effEnergy * 34));
    }

    // 5. Modern Sub-808 / Reese Bass
    if ((sec.id !== "intro" || barInSec >= 3) && sec.id !== "outro") {
      const bRoot = clampMidi(28 + chord.bassPc + (chord.bassPc < 4 ? 12 : 0), 28, 43);
      const bOct = clampMidi(bRoot + 12, 36, 54);
      const bApproach = clampMidi(28 + nextChord.bassPc + (nextChord.bassPc < 4 ? 12 : 0), 28, 43) + (rngDrum() < 0.5 ? -1 : 2);
      const bEvents =
        sec.id === "bridge"
          ? [{ b: 0, d: 3.7, m: bRoot, glide: false }]
          : genre.bassStyle === "reeseRolling"
            ? [
                { b: 0, d: 1.9, m: bRoot, glide: false },
                { b: 2, d: 1.45, m: bRoot, glide: false },
                { b: 3.5, d: 0.48, m: bApproach, glide: true },
              ]
            : genre.bassStyle === "log808"
              ? [
                  { b: 0, d: 0.72, m: bRoot, glide: false },
                  { b: 0.75, d: 0.7, m: bRoot, glide: false },
                  { b: 1.5, d: 0.95, m: bOct, glide: true },
                  { b: 2.5, d: 0.95, m: bRoot, glide: false },
                  { b: 3.5, d: 0.45, m: bApproach, glide: true },
                ]
              : [
                  { b: 0, d: 1.7, m: bRoot, glide: false },
                  { b: 1.75, d: 0.72, m: bRoot, glide: false },
                  { b: 2.5, d: 0.95, m: effEnergy >= 0.85 ? bOct : bRoot, glide: effEnergy >= 0.85 },
                  { b: 3.5, d: 0.45, m: bApproach, glide: true },
                ];

      for (const be of bEvents) {
        const t = barSec + be.b * spBeat + ticksToSec(swingTicks(be.b * BEAT, genre.swing), actualBpm);
        bass.push({
          time: t,
          dur: be.d * spBeat,
          midi: be.m,
          prevMidi: prevBassMidi ?? be.m,
          glide: Boolean(be.glide && prevBassMidi),
          vel: Math.min(1, 0.72 + effEnergy * 0.24),
        });
        tbMidBass.addNote(be.m, barTick + be.b * BEAT, be.d * BEAT * 0.9, 108);
        prevBassMidi = be.m;
      }
    }

    // 6. 4-Bar Call-and-Response Lead Melody (เว้นหายใจ + ยกเสียงคู่แปดใน Final Chorus)
    if (!noLead && (sec.id !== "outro" || barInSec < 2)) {
      let usePat = [];
      if (sec.id.startsWith("chorus")) usePat = chorusPhrases[barInSec % 4];
      else if (sec.id === "bridge") usePat = bridgePhrases[barInSec % 4];
      else if (sec.id === "intro") usePat = barInSec >= 2 ? versePhrases[barInSec % 4].slice(0, 2) : [];
      else usePat = versePhrases[barInSec % 4];

      const regCenter = sec.id === "chorus2" ? 77 : sec.id === "chorus1" ? 74 : sec.id === "pre1" ? 71 : sec.id === "bridge" ? 70 : 67;
      for (let i = 0; i < usePat.length; i++) {
        const ev = usePat[i];
        const tTick = barTick + ev.b * BEAT + swingTicks(ev.b * BEAT, genre.swing);
        const t = barSec + ticksToSec(tTick - barTick, actualBpm);
        const desired = regCenter + ev.s * 2;
        const pool = ev.ct ? scaleAll.filter((m) => chord.pcs.includes(m % 12)) : scaleAll;
        const list = pool.length ? pool : scaleAll;
        let best = list[0];
        let bestD = Infinity;
        for (const m of list) {
          const d = Math.abs(m - desired);
          if (d < bestD) {
            bestD = d;
            best = m;
          }
        }
        const vel = Math.min(1, 0.56 + effEnergy * 0.34 + (ev.acc ? 0.08 : 0));
        lead.push({
          time: t,
          dur: ev.d * spBeat * 0.94,
          midi: best,
          slideFrom: prevLeadMidi && rngLead() < 0.38 ? prevLeadMidi : null,
          vel,
          vowel: vowels[(barCursor + i) % vowels.length],
        });
        tbMidLead.addNote(best, tTick, ev.d * BEAT * 0.9, Math.round(vel * 115));
        prevLeadMidi = best;
      }
    }

    // 7. 3D Orbiting Ear-Candy Arp
    if (!noArp && effEnergy >= 0.54 && sec.id !== "bridge") {
      const steps = effEnergy >= 0.9 ? 8 : 4;
      const hiChord = chord.pcs.map((pc) => 72 + pc);
      for (let i = 0; i < steps; i++) {
        if (rngLead() < 0.14) continue;
        const tTick = barTick + i * (BAR / steps) + swingTicks(i * (BAR / steps), genre.swing);
        const t = barSec + ticksToSec(tTick - barTick, actualBpm);
        const m = hiChord[(i + barInSec) % hiChord.length];
        const angle = ((barCursor * steps + i) * 0.34) % (Math.PI * 2);
        arp.push({ time: t, dur: spBeat * 0.45, midi: m, vel: 0.40 + effEnergy * 0.34, angleRad: angle });
      }
    }

    // 8. 2026 Modern Layered Drums
    const addDrum = (type, beatPos, vel, pan = 0) => {
      const offT = beatPos * BEAT + swingTicks(beatPos * BEAT, genre.swing);
      const t = barSec + ticksToSec(offT, actualBpm);
      drums.push({ type, time: t, vel: Math.max(0.15, Math.min(1, vel)), pan });
      const gmMap = { kick: 36, snare: 38, clap: 39, rim: 37, chat: 42, ohat: 46, ride: 51, crash: 49, tomH: 50, tomM: 47, tomL: 45, shaker: 82 };
      tbMidDrums.addNote(gmMap[type] ?? 42, barTick + offT, S16 * 1.5, Math.round(vel * 115));
      if (type === "kick") kickTimes.push(t);
    };

    if (sec.id === "intro" && barInSec < 2) {
      for (let b = 0; b < 4; b++) {
        addDrum("shaker", b, 0.42, b % 2 === 0 ? -0.35 : 0.35);
        if (b === 1 || b === 3) addDrum("rim", b, 0.46, 0.15);
      }
    } else if (sec.id === "bridge" && barInSec < 3) {
      addDrum("kick", 0, 0.65, 0);
      addDrum("rim", 2, 0.50, 0.15);
      addDrum("shaker", 1, 0.34, -0.3);
      addDrum("shaker", 3, 0.34, 0.3);
    } else if (sec.id === "outro") {
      addDrum("shaker", 0, 0.38, -0.3);
      addDrum("shaker", 2, 0.33, 0.3);
      if (barInSec === 0) addDrum("crash", 0, 0.58, -0.3);
    } else {
      if (isSecStart) addDrum("crash", 0, 0.72 + effEnergy * 0.24, -0.35);

      if ((sec.id === "pre1" || sec.id === "bridge") && isTrans) {
        for (let i = 0; i < 16; i++) {
          const rv = 0.4 + (i / 15) * 0.56;
          if (i % 4 === 0) addDrum("kick", i * 0.25, rv, 0);
          if (i < 12) addDrum("snare", i * 0.25, rv, 0);
          else if (i === 12) addDrum("tomH", i * 0.25, 0.88, -0.35);
          else if (i === 13) addDrum("tomM", i * 0.25, 0.92, 0.0);
          else if (i === 14) addDrum("tomL", i * 0.25, 0.96, 0.35);
          else addDrum("ohat", i * 0.25, 0.9, 0.25);
        }
      } else {
        const isElectro = genre.drumStyle === "electro2026";
        const isPop = genre.drumStyle === "pop2026";
        const isTrap = genre.drumStyle === "trap2026";
        const isAfro = genre.drumStyle === "afro2026";
        const isGarage = genre.drumStyle === "garage2026";

        const kicks = isElectro ? [0, 1, 2, 3]
          : isGarage ? [0, 2.5]
          : isAfro ? [0, 0.75, 2, 2.75]
          : isPop ? [0, 1, 2.5]
          : isTrap ? [0, 1.75, 2.5]
          : [0, 1.5, 2.5];

        for (const kb of kicks) {
          if (isTrans && kb >= 3) continue;
          addDrum("kick", kb, 0.78 + effEnergy * 0.22, 0);
        }

        const mainBack = (isAfro && effEnergy < 0.75) || isGarage ? "rim" : isTrap ? "clap" : "snare";
        addDrum(mainBack, 1, 0.72 + effEnergy * 0.22, 0);
        if (effEnergy >= 0.76 && (mainBack === "snare" || isGarage)) addDrum("clap", 1, 0.65 + effEnergy * 0.2, 0);
        if (!isTrans) {
          addDrum(mainBack, 3, 0.76 + effEnergy * 0.22, 0);
          if (effEnergy >= 0.76 && (mainBack === "snare" || isGarage)) addDrum("clap", 3, 0.68 + effEnergy * 0.2, 0);
        }

        if (!isElectro && !isTrap) {
          if (rngDrum() < (isGarage ? 0.9 : 0.72)) addDrum("snare", isGarage ? 1.75 : 1.75, isGarage ? 0.42 : 0.28, -0.1);
          if (!isTrans && rngDrum() < (isGarage ? 0.85 : 0.68)) addDrum("snare", 2.75, isGarage ? 0.40 : 0.30, 0.1);
        }

        const nHats = isTrap || isAfro || isGarage ? 16 : 8;
        for (let i = 0; i < nHats; i++) {
          if (isTrans && i >= nHats * 0.75) continue;
          const hb = (i * 4) / nHats;
          if (isGarage && i % 4 === 0) continue; // open pocket on 2-step beats
          if (isTrap && rngDrum() < 0.22 && (i === 6 || i === 11 || i === 14)) {
            for (let r = 0; r < 3; r++) addDrum("chat", hb + (r * 0.25) / 3, 0.45 + r * 0.14, 0.22);
          } else {
            const isOhat = effEnergy >= 0.86 && ((nHats === 8 && i === 7) || (nHats === 16 && (i === 10 || (isGarage && i === 2))));
            addDrum(isOhat ? "ohat" : effEnergy >= 0.92 && isElectro && i % 2 === 0 ? "ride" : "chat", hb, i % 4 === 0 ? 0.72 : 0.42, 0.24);
          }
          if (effEnergy >= 0.72 && i % 2 === 1 && nHats === 8) addDrum("shaker", hb, 0.36, -0.3);
        }

        if (isTrans) {
          addDrum("snare", 3.0, 0.78, 0);
          addDrum("tomH", 3.25, 0.82, -0.35);
          addDrum("tomM", 3.5, 0.86, 0.0);
          addDrum("tomL", 3.75, 0.92, 0.35);
        }
      }
    }

    barCursor++;
  }

  const totalBars = barCursor;
  const durationSec = totalBars * secPerBar + 2.4;
  const endTick = Math.ceil((durationSec * actualBpm * PPQ) / 60);

  const keysMidiBytes = buildMidiFile({ bpm: actualBpm, markers: [], trackBuilders: [tbKeysOnly], songEndTick: endTick });
  const guitarMidiBytes = buildMidiFile({ bpm: actualBpm, markers: [], trackBuilders: [tbGtrOnly], songEndTick: endTick });
  const stringsMidiBytes = buildMidiFile({ bpm: actualBpm, markers: [], trackBuilders: [tbStrOnly], songEndTick: endTick });
  const midiBytes = buildMidiFile({
    bpm: actualBpm,
    markers,
    trackBuilders: [tbMidKeys, tbMidGtr, tbMidStr, tbMidBass, tbMidLead, tbMidPads, tbMidDrums],
    songEndTick: endTick,
  });

  const cleanPrompt = prompt.trim();
  const title = cleanPrompt ? cleanPrompt.slice(0, 56) : `${genre.name} · ${NOTE_NAMES[actualKey]} ${genre.scale === "minor" ? "Min" : "Maj"}`;

  return {
    keysMidiBytes,
    guitarMidiBytes,
    stringsMidiBytes,
    midiBytes,
    drums,
    kickTimes,
    bass,
    pads,
    lead,
    arp,
    fx,
    meta: {
      title,
      prompt: cleanPrompt,
      genreId: genre.id,
      genreName: genre.name,
      genreAccent: genre.accent,
      keyRoot: actualKey,
      scale: genre.scale,
      keyName: `${NOTE_NAMES[actualKey]} ${genre.scale === "minor" ? "Minor" : "Major"}`,
      bpm: actualBpm,
      seed: actualSeed,
      drumSeed,
      leadSeed,
      chordSeed,
      keysProg,
      guitarProg,
      stringsProg,
      moods,
      noLead,
      noArp,
      totalBars,
      secPerBar,
      durationSec,
      sections: sectionsMeta,
      chords: chordTimeline,
      spatialMap: structuredClone(genre.spatialMap),
      sidechainDefault: genre.sidechainDefault,
      bassStyle: genre.bassStyle,
      padStyle: genre.padStyle,
      leadStyle: genre.leadStyle,
      drumStyle: genre.drumStyle,
    },
  };
}

/** Suno-style Stem Remix: สร้างใหม่เฉพาะกลอง, เมโลดี้ลีด, หรือคอร์ด โดยคงท่อนอื่นเดิม */
export function regenerateStem(song, stemKind, newSeed = Math.floor(1000 + Math.random() * 89000)) {
  const m = song.meta;
  const overrides = {
    keysProg: m.keysProg,
    guitarProg: m.guitarProg,
    stringsProg: m.stringsProg,
    moods: m.moods,
    noLead: m.noLead,
    noArp: m.noArp,
    drumSeed: stemKind === "drums" ? newSeed : m.drumSeed,
    leadSeed: stemKind === "lead" ? newSeed : m.leadSeed,
    chordSeed: stemKind === "chords" ? newSeed : m.chordSeed,
  };
  return compose2026Song({
    prompt: m.prompt,
    genreId: m.genreId,
    keyRoot: m.keyRoot,
    bpm: m.bpm,
    seed: m.seed,
    overrides,
  });
}

/** ส่งออกข้อมูลเพลงเป็น JSON (ไม่รวม byte arrays ใหญ่) */
export function exportSongJson(song) {
  return JSON.stringify(
    {
      version: "2026.1",
      meta: song.meta,
      counts: {
        drums: song.drums.length,
        bass: song.bass.length,
        lead: song.lead.length,
        pads: song.pads.length,
        arp: song.arp.length,
        fx: song.fx.length,
      },
    },
    null,
    2,
  );
}
