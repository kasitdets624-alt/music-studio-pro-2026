// ตัวเข้ารหัสไฟล์ Standard MIDI Format 1 (480 PPQ) สำหรับ SpessaSynth และ DAW ทั่วไป
// รองรับ Tempo, Time Signature, Track Name, Section Marker, Program/Bank, CC (Pan/Vol/Exp/Mod/Sustain/Reverb/Chorus), Pitch Bend, Note On/Off

export const PPQ = 480;

function vlq(value) {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.push((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes.reverse();
}

function u16be(v) {
  return [(v >> 8) & 0xff, v & 0xff];
}

function u32be(v) {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function asciiBytes(str) {
  return Array.from(new TextEncoder().encode(String(str)));
}

/** ลำดับความสำคัญใน tick เดียวกัน: Program/CC/Pitch -> NoteOff -> NoteOn -> EndOfTrack */
const ORDER = { meta: 0, program: 1, cc: 2, pitch: 3, off: 4, on: 5, eot: 9 };

function encodeTrack(events, maxTick) {
  const sorted = events
    .slice()
    .sort((a, b) => a.tick - b.tick || (ORDER[a.kind] ?? 6) - (ORDER[b.kind] ?? 6) || (a.pitch ?? 0) - (b.pitch ?? 0));

  const out = [];
  let prev = 0;
  for (const ev of sorted) {
    const tick = Math.max(prev, Math.round(ev.tick));
    const delta = tick - prev;
    prev = tick;
    out.push(...vlq(delta), ...ev.bytes);
  }
  const endTick = Math.max(prev, Math.round(maxTick ?? prev));
  out.push(...vlq(endTick - prev), 0xff, 0x2f, 0x00);

  return new Uint8Array([0x4d, 0x54, 0x72, 0x6b, ...u32be(out.length), ...out]);
}

/** สร้างอีเวนต์เมตา Text/Marker/Tempo */
export function evTempo(tick, bpm) {
  const usPerBeat = Math.round(60_000_000 / Math.max(30, Math.min(300, bpm)));
  return { tick, kind: "meta", bytes: [0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff] };
}

export function evTimeSig(tick, num = 4, denPow2 = 2) {
  return { tick, kind: "meta", bytes: [0xff, 0x58, 0x04, num, denPow2, 24, 8] };
}

export function evTrackName(name) {
  const data = asciiBytes(name);
  return { tick: 0, kind: "meta", bytes: [0xff, 0x03, ...vlq(data.length), ...data] };
}

export function evMarker(tick, text) {
  const data = asciiBytes(text);
  return { tick, kind: "meta", bytes: [0xff, 0x06, ...vlq(data.length), ...data] };
}

export function evProgram(tick, ch, prog) {
  return { tick, kind: "program", bytes: [0xc0 | (ch & 0x0f), prog & 0x7f] };
}

export function evCC(tick, ch, cc, val) {
  return { tick, kind: "cc", bytes: [0xb0 | (ch & 0x0f), cc & 0x7f, Math.max(0, Math.min(127, Math.round(val)))] };
}

export function evPitchBend(tick, ch, val14 = 8192) {
  const v = Math.max(0, Math.min(16383, Math.round(val14)));
  return { tick, kind: "pitch", bytes: [0xe0 | (ch & 0x0f), v & 0x7f, (v >> 7) & 0xff] };
}

/** Helper สำหรับจัดการโน้ตในหนึ่งแทร็ก โดยป้องกันโน้ตซ้อน/ค้างบน pitch เดียวกัน */
export class TrackBuilder {
  constructor(channel, name, program, opts = {}) {
    this.channel = channel & 0x0f;
    this.name = name;
    this.program = program;
    this.opts = opts;
    this.notes = [];
    this.ccs = [];
    this.initDone = false;
  }

  init() {
    if (this.initDone) return;
    this.initDone = true;
    const ch = this.channel;
    this.ccs.push(evTrackName(this.name));
    if (this.opts.bankMSB !== undefined) this.ccs.push(evCC(0, ch, 0, this.opts.bankMSB));
    if (this.opts.bankLSB !== undefined) this.ccs.push(evCC(0, ch, 32, this.opts.bankLSB));
    this.ccs.push(evProgram(0, ch, this.program));
    this.ccs.push(evCC(0, ch, 7, this.opts.volume ?? 100));
    this.ccs.push(evCC(0, ch, 10, this.opts.pan ?? 64));
    this.ccs.push(evCC(0, ch, 11, this.opts.expression ?? 112));
    this.ccs.push(evCC(0, ch, 91, this.opts.reverb ?? 42));
    this.ccs.push(evCC(0, ch, 93, this.opts.chorus ?? 14));
    this.ccs.push(evCC(0, ch, 1, 0));
    this.ccs.push(evPitchBend(0, ch, 8192));
  }

  addNote(pitch, startTick, durTicks, velocity = 96) {
    this.init();
    const p = Math.max(0, Math.min(127, Math.round(pitch)));
    const st = Math.max(0, Math.round(startTick));
    const dur = Math.max(20, Math.round(durTicks));
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    this.notes.push({ pitch: p, start: st, end: st + dur, vel });
  }

  cc(tick, num, val) {
    this.init();
    this.ccs.push(evCC(Math.max(0, Math.round(tick)), this.channel, num, val));
  }

  bend(tick, val14) {
    this.init();
    this.ccs.push(evPitchBend(Math.max(0, Math.round(tick)), this.channel, val14));
  }

  buildEvents(songEndTick) {
    this.init();
    const ch = this.channel;
    const events = [...this.ccs];

    // เรียงตาม pitch แล้ว start เพื่อหั่นโน้ตเก่าก่อนโน้ตใหม่บนโน้ตเดียวกัน (ไม่ค้าง 100%)
    const byPitch = new Map();
    for (const n of this.notes) {
      if (!byPitch.has(n.pitch)) byPitch.set(n.pitch, []);
      byPitch.get(n.pitch).push(n);
    }
    for (const [pitch, list] of byPitch) {
      list.sort((a, b) => a.start - b.start);
      for (let i = 0; i < list.length; i++) {
        const cur = list[i];
        const next = list[i + 1];
        const clampedEnd = next ? Math.min(cur.end, Math.max(cur.start + 12, next.start - 4)) : cur.end;
        const safeEnd = Math.min(songEndTick - 4, clampedEnd);
        if (cur.start >= safeEnd - 8) continue;
        events.push({ tick: cur.start, kind: "on", pitch, bytes: [0x90 | ch, pitch, cur.vel] });
        events.push({ tick: safeEnd, kind: "off", pitch, bytes: [0x80 | ch, pitch, 0] });
      }
    }
    // ปล่อยคันเหยียบ sustain และคืน pitch bend ตอนจบเพลง
    events.push(evCC(Math.max(0, songEndTick - 2), ch, 64, 0));
    events.push(evPitchBend(Math.max(0, songEndTick - 2), ch, 8192));
    return events;
  }
}

/** รวมทุกแทร็กเป็นไฟล์ SMF Format 1 */
export function buildMidiFile({ bpm, timeSig = { num: 4, denPow2: 2 }, tempoEvents = [], markers = [], trackBuilders = [], songEndTick }) {
  const metaEvents = [evTrackName("Studio Arrangement"), evTimeSig(0, timeSig.num ?? 4, timeSig.denPow2 ?? 2), evTempo(0, bpm)];
  for (const t of tempoEvents) metaEvents.push(evTempo(t.tick, t.bpm));
  for (const m of markers) metaEvents.push(evMarker(m.tick, m.label));

  const tracks = [encodeTrack(metaEvents, songEndTick)];
  for (const tb of trackBuilders) {
    tracks.push(encodeTrack(tb.buildEvents(songEndTick), songEndTick));
  }

  const header = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // length 6
    0x00, 0x01,             // format 1
    ...u16be(tracks.length),
    ...u16be(PPQ),
  ]);

  const totalLen = header.length + tracks.reduce((s, t) => s + t.length, 0);
  const out = new Uint8Array(totalLen);
  out.set(header, 0);
  let pos = header.length;
  for (const t of tracks) {
    out.set(t, pos);
    pos += t.length;
  }
  return out;
}
