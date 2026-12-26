import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";
import { createStemsZip, encodeFlacLossless, encodeMp3WithId3 } from "../src/audio/encoders.js";
import { applyMasteringTarget, createDefaultEqBands, evalBiquadMagnitudeDb } from "../src/audio/fx-rack.js";
import { quantizeTime } from "../src/audio/midi-input.js";
import {
  correctVocalPitchBuffer,
  detectPitchTimeline,
  detectPitchYIN,
  estimateAudioBpm,
  midiToFreq,
  snapMidiToScale,
  suggestChordsForMelody,
} from "../src/audio/pitch-engine.js";
import { calcBitrateKbps, encodeWaveExtensible, measureMasteringStats, parseWaveHeader } from "../src/audio/wav-hires.js";
import { SECTION_TEMPLATES, compose2026Song, exportSongJson, parsePrompt2026, regenerateStem } from "../src/composer/composer-2026.js";
import { GENRE_2026_LIST, INSTRUMENT_PRESETS } from "../src/composer/genres-2026.js";
import { createHistoryStack } from "../src/state/history.js";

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

test("Pillar 1: YIN Pitch Detection, Key-Locked Auto-Tune, Hum-to-Melody + Chord Suggestion & BPM Estimator", () => {
  const sr = 48000;
  // 1. Single pitch YIN detection (A4 = 440 Hz)
  const tone = Float32Array.from({ length: 2048 }, (_, i) => 0.45 * Math.sin((2 * Math.PI * 440 * i) / sr));
  const est = detectPitchYIN(tone, sr);
  assert.ok(Math.abs(est.freq - 440) < 2.0, `Expected ~440 Hz, got ${est.freq}`);
  assert.ok(est.confidence > 0.9);

  // Silent edge case
  const silent = new Float32Array(2048);
  const estSilent = detectPitchYIN(silent, sr);
  assert.equal(estSilent.freq, 0);

  // 2. Key-Locked Auto-Tune snaps detuned C#4+30c -> D4 in C major (or C4)
  assert.equal(snapMidiToScale(61.3, 0, "major"), 62); // D4 in C major
  const detunedHz = midiToFreq(69.32); // A4 sharp by 32 cents
  const vocal = Float32Array.from({ length: sr }, (_, i) => 0.4 * Math.sin((2 * Math.PI * detunedHz * i) / sr));
  const tuned = correctVocalPitchBuffer(vocal, sr, 0, "major", { strength: 1.0, retuneSpeed: 0.95 });
  assert.equal(tuned.length, vocal.length);
  const tunedEst = detectPitchYIN(tuned.subarray(sr * 0.4, sr * 0.4 + 2048), sr);
  assert.ok(Math.abs(tunedEst.freq - 440) < Math.abs(detunedHz - 440), `Auto-tune should pull ${detunedHz.toFixed(1)}Hz closer to 440Hz, got ${tunedEst.freq.toFixed(1)}Hz`);

  // 3. Hum-to-Melody (4 distinct notes: C4, E4, G4, A4) -> MIDI + Diatonic Chord Suggestion
  const noteMidis = [60, 64, 67, 69];
  const segLen = Math.floor(sr * 0.5);
  const hum = new Float32Array(segLen * noteMidis.length);
  for (let k = 0; k < noteMidis.length; k++) {
    const hz = midiToFreq(noteMidis[k]);
    for (let i = 0; i < segLen; i++) {
      const env = Math.min(1, i / 400) * Math.min(1, (segLen - i) / 400);
      hum[k * segLen + i] = 0.42 * env * Math.sin((2 * Math.PI * hz * i) / sr);
    }
  }
  const detected = detectPitchTimeline(hum, sr, { keyRoot: 0, scale: "major", bpm: 120, quantize: true });
  assert.ok(detected.length >= 4, `Expected >=4 hum notes, got ${detected.length}`);
  const chords = suggestChordsForMelody(detected, 0, "major", 2.0, 4);
  assert.ok(chords.length >= 1);
  assert.ok(chords[0].symbol.length > 0);

  // Empty audio edge case
  assert.deepEqual(detectPitchTimeline(new Float32Array(0), sr), []);

  // 4. BPM Estimator on 120 BPM pulse train (0.5s beat interval)
  const clickTrack = new Float32Array(sr * 6);
  for (let b = 0; b < 12; b++) {
    const start = Math.floor(b * 0.5 * sr);
    for (let i = 0; i < 600 && start + i < clickTrack.length; i++) {
      clickTrack[start + i] = Math.exp(-i / 140) * Math.sin((2 * Math.PI * 120 * i) / sr);
    }
  }
  const estBpm = estimateAudioBpm(clickTrack, sr);
  assert.ok(Math.abs(estBpm - 120) <= 3, `Expected ~120 BPM, got ${estBpm}`);
});

test("Pillar 2 & 3: Arranger (3/4, 6/8, Drop Silence, Key Mod +2, Tempo Ramp, Custom Sections), Groove, SF3 Acoustic Drums & Thai Instruments", () => {
  // Thai & Cultural Instruments in presets
  assert.ok(INSTRUMENT_PRESETS.keys.some((p) => p.prog === 13)); // Ranat Ek
  assert.ok(INSTRUMENT_PRESETS.guitar.some((p) => p.prog === 105)); // Phin
  assert.ok(INSTRUMENT_PRESETS.strings.some((p) => p.prog === 110)); // Saw Duang

  // 3/4 and 6/8 Time Signatures
  const waltz = compose2026Song({ genreId: "tpop-modern-2026", bpm: 120, seed: 100, overrides: { timeSignature: "3/4" } });
  assert.equal(waltz.meta.timeSignature, "3/4");
  assert.equal(waltz.meta.beatsPerBar, 3);
  assert.equal(waltz.meta.secPerBar, 1.5);

  const comp68 = compose2026Song({ genreId: "modern-rnb-2026", bpm: 100, seed: 100, overrides: { timeSignature: "6/8" } });
  assert.equal(comp68.meta.timeSignature, "6/8");
  assert.equal(comp68.meta.beatsPerBar, 3);

  // Drop Silence before Chorus + Final Chorus Key Modulation (+2) + Tempo Ramp + Groove Laid-Back + Acoustic Drums MIDI
  const base = compose2026Song({ genreId: "cyber-synthpop-2026", bpm: 120, seed: 555 });
  const arr = compose2026Song({
    genreId: "cyber-synthpop-2026",
    bpm: 120,
    seed: 555,
    overrides: {
      dropSilence: true,
      keyModulation: 2,
      tempoRamp: "outroRitard",
      grooveFeel: "laidback",
    },
  });
  assert.equal(String.fromCharCode(...arr.drumsMidiBytes.slice(0, 4)), "MThd");
  const ch2 = arr.meta.sections.find((s) => s.id === "chorus2");
  assert.equal(ch2.keyRoot, (arr.meta.keyRoot + 2) % 12, "Final Chorus should modulate +2 semitones");
  assert.ok(arr.meta.durationSec > base.meta.durationSec + 0.3, "Outro ritardando should lengthen duration");

  // Drop Silence should clear drum hits in the last 1.25 beats before Chorus 1
  const ch1 = arr.meta.sections.find((s) => s.id === "chorus1");
  const spBeat = 60 / arr.meta.bpm;
  const drumsInDropZone = arr.drums.filter((d) => d.time >= ch1.startSec - spBeat * 1.2 && d.time < ch1.startSec - 0.01);
  assert.equal(drumsInDropZone.length, 0, `Expected 0 drums during drop silence before chorus, got ${drumsInDropZone.length}`);

  // Custom Reordered / Added Sections
  const customSecs = [
    { ...SECTION_TEMPLATES.intro, id: "intro_a", bars: 2 },
    { ...SECTION_TEMPLATES.chorus, id: "chorus_a", bars: 4 },
    { ...SECTION_TEMPLATES.drop, id: "drop_a", bars: 4 },
  ];
  const customSong = compose2026Song({ genreId: "uk-garage-2026", seed: 77, overrides: { sections: customSecs } });
  assert.equal(customSong.meta.totalBars, 10);
  assert.equal(customSong.meta.sections.length, 3);
});

test("Pillar 3: Full Undo / Redo History Stack", () => {
  const h = createHistoryStack(3);
  assert.equal(h.canUndo(), false);
  assert.equal(h.undo(), null);
  h.init({ v: 1 }, "Init");
  h.push({ v: 2 }, "Edit A");
  h.push({ v: 3 }, "Edit B");
  h.push({ v: 4 }, "Edit C");
  assert.equal(h.canUndo(), true);
  assert.equal(h.undo().state.v, 3);
  assert.equal(h.undo().state.v, 2);
  assert.equal(h.canRedo(), true);
  assert.equal(h.redo().state.v, 3);
  // New edit after undo clears redo branch
  h.push({ v: 99 }, "Branch");
  assert.equal(h.canRedo(), false);
  assert.equal(h.undo().state.v, 3);
});

test("Pillar 4: Visual Parametric EQ Math & Mastering Target Presets (Spotify -14, Apple -16, Club -8, Atmos -18 LUFS)", () => {
  const bands = createDefaultEqBands();
  bands[0].enabled = true;
  bands[0].freq = 120; // Low-cut HPF at 120 Hz
  bands[2].freq = 1000;
  bands[2].gain = 6.0; // +6 dB bell at 1 kHz
  bands[4].freq = 8000;
  bands[4].gain = 4.0; // +4 dB high shelf

  assert.ok(evalBiquadMagnitudeDb(bands, 30, 48000) < -18, "HPF at 120Hz must strongly attenuate 30Hz");
  assert.ok(Math.abs(evalBiquadMagnitudeDb(bands, 1000, 48000) - 6.0) < 0.8, "Bell at 1kHz must boost ~+6dB");
  assert.ok(evalBiquadMagnitudeDb(bands, 14000, 48000) > 3.2, "High shelf must boost 14kHz");

  // Mastering Target Presets accuracy & 0-clipping guarantee
  const sr = 48000;
  const makeTestSignal = () => {
    const n = sr * 2;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = 0.22 * Math.sin((2 * Math.PI * 110 * i) / sr) + 0.14 * Math.sin((2 * Math.PI * 880 * i) / sr);
      L[i] = s;
      R[i] = s * 0.95;
    }
    return [L, R];
  };

  for (const [presetId, targetLufs, maxTp] of [
    ["spotify", -14.0, -0.95],
    ["apple", -16.0, -0.95],
    ["club", -8.0, -0.45],
    ["atmos", -18.0, -0.95],
  ]) {
    const chs = makeTestSignal();
    const { stats } = applyMasteringTarget(chs, sr, presetId);
    assert.ok(Math.abs(stats.lufs - targetLufs) <= 1.2, `${presetId}: expected ~${targetLufs} LUFS, got ${stats.lufs}`);
    assert.ok(stats.truePeakDb <= maxTp + 0.05, `${presetId}: truePeak ${stats.truePeakDb} exceeded ${maxTp}`);
    assert.equal(stats.clipCount, 0, `${presetId}: clipCount must be 0`);
  }
});

test("Pillar 5: Quantizer (50-100%), MP3+ID3v2+Cover, Lossless FLAC (16/24-bit) & 1-Click ZIP All Stems", () => {
  // Quantizer: 120 BPM -> beat=0.5s, 1/16 step=0.125s. Off-grid 0.145s -> nearest 0.125s
  assert.equal(quantizeTime(0.145, 0.5, 4, 1.0), 0.125);
  assert.equal(quantizeTime(0.145, 0.5, 4, 0.5), 0.135);

  const sr = 48000;
  const n = 5000; // intentionally NOT a multiple of 4096 to verify partial final FLAC block!
  const L = Float32Array.from({ length: n }, (_, i) => 0.35 * Math.sin((2 * Math.PI * 440 * i) / sr));
  const R = Float32Array.from({ length: n }, (_, i) => 0.35 * Math.sin((2 * Math.PI * 554.37 * i) / sr));
  const fakeCover = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const meta = { title: "Test Track 2026", artist: "Studio AI", album: "2026 Pro", genre: "T-Pop", year: "2026", bpm: 112, key: "A Major" };

  // 1. MP3 + ID3v2.3 + APIC Cover Art
  const mp3 = encodeMp3WithId3([L, R], sr, { kbps: 320, metadata: meta, coverBytes: fakeCover, coverMime: "image/jpeg" });
  assert.equal(String.fromCharCode(mp3[0], mp3[1], mp3[2]), "ID3");
  assert.equal(mp3[3], 3); // ID3v2.3
  assert.ok(mp3.length > 2000, `MP3 too small: ${mp3.length}`);
  const id3Str = new TextDecoder("latin1").decode(mp3.subarray(0, 220));
  assert.ok(id3Str.includes("TIT2") && id3Str.includes("TPE1") && id3Str.includes("APIC"), "ID3v2 must include TIT2, TPE1, APIC");

  // 2. Pure-JS Lossless FLAC (16-bit & 24-bit)
  for (const bd of [16, 24]) {
    const flac = encodeFlacLossless([L, R], sr, { bitDepth: bd, metadata: meta, coverBytes: fakeCover, coverMime: "image/jpeg" });
    assert.equal(String.fromCharCode(flac[0], flac[1], flac[2], flac[3]), "fLaC");
    assert.equal(flac[4] & 0x7f, 0); // STREAMINFO block
    assert.ok(flac.length > n * 2 * (bd / 8), `FLAC ${bd}-bit size sanity check`);
  }

  // 3. 1-Click ZIP All Stems round-trip verification via fflate.unzipSync
  const wav = encodeWaveExtensible([L, R], sr, { bitDepth: 24, layout: "2.0" });
  const zip = createStemsZip({
    "master.wav": wav,
    "stems/01-drums.wav": wav.subarray(0, 256),
    "project.json": new TextEncoder().encode('{"ok":true}'),
    "cover.jpg": fakeCover,
  });
  assert.equal(zip[0], 0x50); // 'P'
  assert.equal(zip[1], 0x4b); // 'K'
  const extracted = unzipSync(zip);
  assert.deepEqual(Object.keys(extracted).sort(), ["cover.jpg", "master.wav", "project.json", "stems/01-drums.wav"]);
  assert.equal(extracted["master.wav"].length, wav.length);
  assert.equal(new TextDecoder().decode(extracted["project.json"]), '{"ok":true}');
});

test("Regressions: TD-PSOLA octave-down harmony & FLAC 96 kHz srCode (0x0e)", () => {
  const sr = 48000;
  // 1. Octave-down (-7 diatonic steps in C major from A4=440Hz -> A3=220Hz) without spike/leak
  const a4 = Float32Array.from({ length: sr }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / sr));
  const octDown = correctVocalPitchBuffer(a4, sr, 0, "major", { strength: 1.0, retuneSpeed: 0.95, harmonyScaleSteps: -7 });
  const estDown = detectPitchYIN(octDown.subarray(Math.floor(sr * 0.3), Math.floor(sr * 0.3) + 2048), sr);
  assert.ok(Math.abs(estDown.freq - 220) < 8, `Expected ~220 Hz octave-down harmony, got ${estDown.freq.toFixed(1)} Hz`);
  let maxStep = 0;
  for (let i = 1; i < octDown.length; i++) {
    const d = Math.abs(octDown[i] - octDown[i - 1]);
    if (d > maxStep) maxStep = d;
  }
  assert.ok(maxStep < 0.25, `Octave-down waveform had harsh spike: maxStep=${maxStep.toFixed(4)}`);

  // 2. FLAC 96 kHz must use srCode 0x0e (rate/10 = 9600), not overflowing 0x0d
  const n = 256;
  const sig = Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 1000 * i) / 96000));
  const flac96 = encodeFlacLossless([sig, sig], 96000, { bitDepth: 16 });
  // Find first frame sync 0xff 0xf8 after metadata blocks
  let off = 4;
  while (off < flac96.length) {
    const hdr = flac96[off];
    const isLast = (hdr & 0x80) !== 0;
    const len = (flac96[off + 1] << 16) | (flac96[off + 2] << 8) | flac96[off + 3];
    off += 4 + len;
    if (isLast) break;
  }
  assert.equal(flac96[off], 0xff);
  assert.equal(flac96[off + 1], 0xf8);
  assert.equal(flac96[off + 2] & 0x0f, 0x0e, "96 kHz FLAC frame must use srCode 0x0e");
});
