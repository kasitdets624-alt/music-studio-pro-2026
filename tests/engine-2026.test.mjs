import test from "node:test";
import assert from "node:assert/strict";
import { calcBitrateKbps, encodeWaveExtensible, measureMasteringStats, parseWaveHeader } from "../src/audio/wav-hires.js";
import { compose2026Song, exportSongJson, parsePrompt2026, regenerateStem } from "../src/composer/composer-2026.js";
import { GENRE_2026_LIST } from "../src/composer/genres-2026.js";

test("encodeWaveExtensible สร้าง Header 48 kHz / 24-bit / 2.0, 5.1, 7.1 ตามมาตรฐาน SMPTE ถูกต้อง", () => {
  const sr = 48000;
  const n = 4800;
  const makeChs = (count) => Array.from({ length: count }, (_, c) => Float32Array.from({ length: n }, (_, i) => 0.4 * Math.sin((2 * Math.PI * (110 + c * 55) * i) / sr)));

  for (const [layout, chCount, mask, bitrate] of [
    ["2.0", 2, 0x00000003, 2304],
    ["5.1", 6, 0x0000003f, 6912],
    ["7.1", 8, 0x0000063f, 9216],
  ]) {
    assert.equal(calcBitrateKbps(sr, 24, layout), bitrate);
    const wav = encodeWaveExtensible(makeChs(chCount), sr, { bitDepth: 24, layout });
    const h = parseWaveHeader(wav);
    assert.equal(h.riff, "RIFF");
    assert.equal(h.wave, "WAVE");
    assert.equal(h.formatTag, 0xfffe);
    assert.equal(h.channels, chCount);
    assert.equal(h.sampleRate, 48000);
    assert.equal(h.bitDepth, 24);
    assert.equal(h.channelMask, mask);
    assert.equal(h.subFormatTag, 1);
    assert.equal(h.dataSize, n * chCount * 3);
    assert.equal(wav.length, 68 + h.dataSize);
  }

  const wav32 = encodeWaveExtensible(makeChs(2), sr, { bitDepth: 32, layout: "2.0" });
  const h32 = parseWaveHeader(wav32);
  assert.equal(h32.bitDepth, 32);
  assert.equal(h32.subFormatTag, 3);
});

test("measureMasteringStats วัดความกว้างสเตอริโอ, Mono <130Hz และ 0 clipping", () => {
  const sr = 48000;
  const n = sr * 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const sub = 0.25 * Math.sin((2 * Math.PI * 60 * i) / sr);
    const hiL = 0.2 * Math.sin((2 * Math.PI * 1800 * i) / sr);
    const hiR = 0.2 * Math.cos((2 * Math.PI * 2100 * i) / sr);
    L[i] = sub + hiL;
    R[i] = sub + hiR;
  }
  const st = measureMasteringStats([L, R], sr);
  assert.ok(st.lowEndCorr > 0.96, `lowEndCorr=${st.lowEndCorr}`);
  assert.ok(st.stereoCorr < 0.75, `stereoCorr=${st.stereoCorr}`);
  assert.equal(st.clipCount, 0);
  assert.ok(st.lufs > -25 && st.lufs < -5);
});

test("compose2026Song ครบ 8 แนว 2026: Bridge + 3 SF3 Stems + 4-Bar Call-and-Response Phrasing", () => {
  assert.equal(GENRE_2026_LIST.length, 8);
  assert.equal(parsePrompt2026("T-Pop 112 bpm อบอุ่น").genreId, "tpop-modern-2026");
  assert.equal(parsePrompt2026("UK Garage 132 bpm").genreId, "uk-garage-2026");
  assert.equal(parsePrompt2026("R&B หนึบๆ 92 bpm").genreId, "modern-rnb-2026");
  assert.equal(parsePrompt2026("synthpop 124 bpm").genreId, "cyber-synthpop-2026");

  const instParsed = parsePrompt2026("Lo-Fi ชิล ไม่มีลีด");
  assert.equal(instParsed.genreId, "lofi-chillhop-2026");
  assert.equal(instParsed.noLead, true);
  assert.ok(instParsed.moods.includes("chill"));

  for (const g of GENRE_2026_LIST) {
    const song = compose2026Song({ genreId: g.id, seed: 2026 });
    assert.equal(song.meta.totalBars, 48);
    assert.equal(song.meta.sections.length, 8);
    assert.ok(song.meta.sections.some((s) => s.id === "bridge"), `${g.id} bridge`);
    assert.ok(song.drums.length > 200, `${g.id} drums`);
    assert.ok(song.kickTimes.length >= 50, `${g.id} kicks`);
    assert.ok(song.bass.length >= 36, `${g.id} bass`);
    assert.ok(song.pads.length >= 30, `${g.id} pads`);
    assert.ok(song.lead.length >= 60, `${g.id} lead`);
    assert.ok(song.arp.length >= 40, `${g.id} arp`);
    assert.ok(song.fx.some((x) => x.type === "riser"), `${g.id} riser`);
    assert.ok(song.fx.some((x) => x.type === "subDrop"), `${g.id} subDrop`);
    assert.equal(String.fromCharCode(...song.keysMidiBytes.slice(0, 4)), "MThd");
    assert.equal(String.fromCharCode(...song.guitarMidiBytes.slice(0, 4)), "MThd");
    assert.equal(String.fromCharCode(...song.stringsMidiBytes.slice(0, 4)), "MThd");
    assert.equal(String.fromCharCode(...song.midiBytes.slice(0, 4)), "MThd");

    // Verify chorus1 melody is NOT an identical 1-bar copy (4-bar phrasing produces >= 3 unique bar note counts or pitches)
    const ch1 = song.meta.sections.find((s) => s.id === "chorus1");
    const spb = song.meta.secPerBar;
    const barSigs = new Set();
    for (let b = 0; b < 4; b++) {
      const notesInBar = song.lead.filter((n) => n.time >= ch1.startSec + b * spb && n.time < ch1.startSec + (b + 1) * spb);
      barSigs.add(notesInBar.map((n) => `${n.midi}@${Math.round((n.time - (ch1.startSec + b * spb)) * 100)}`).join(","));
    }
    assert.ok(barSigs.size >= 3, `${g.id} expected varied 4-bar chorus phrasing, got ${barSigs.size}`);
  }
});

test("noLead / instrumental + regenerateStem + exportSongJson", () => {
  const inst = compose2026Song({ prompt: "Lo-Fi ชิล ไม่มีลีด", seed: 777 });
  assert.equal(inst.lead.length, 0);

  const base = compose2026Song({ genreId: "tpop-modern-2026", seed: 2026 });
  const remixedLead = regenerateStem(base, "lead", 9999);
  assert.equal(remixedLead.meta.drumSeed, base.meta.drumSeed);
  assert.notEqual(remixedLead.meta.leadSeed, base.meta.leadSeed);

  const json = JSON.parse(exportSongJson(base));
  assert.equal(json.version, "2026.1");
  assert.equal(json.meta.genreId, "tpop-modern-2026");
  assert.ok(json.counts.drums > 200);
});
