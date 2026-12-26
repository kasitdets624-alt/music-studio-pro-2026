// End-to-End Real Chromium Browser Verification for Music Studio Pro 2026
// Verifies subpath /music-studio-pro-2026/, 4 Real SF3 stems, live audio, Vocals/Auto-Tune/Hum-to-Melody,
// Guitar Cab IR, Sample Import, Arranger/Automation/Undo-Redo, Parametric EQ/FX Rack, Mastering/Ref A-B,
// Native Chrome AudioContext.decodeAudioData() on exported MP3 & FLAC (16/24-bit), ZIP Stems, Visualizer Video (.WebM),
// and Desktop (1440x900) + Mobile (390x844) responsive layouts!

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const req = createRequire(import.meta.url);
const { chromium } = req("C:/Users/Pai/Projects/sites/music-studio-gemini/node_modules/@playwright/test");

const TARGET_URL = process.env.E2E_URL || null;
const PORT = 8711;
let srv = null;

if (!TARGET_URL) {
  srv = spawn(process.execPath, ["tools/preview.mjs"], {
    env: { ...process.env, MS_PORT: String(PORT) },
    stdio: "pipe",
  });
  await new Promise((r) => setTimeout(r, 900));
}

const url = TARGET_URL || `http://127.0.0.1:${PORT}/music-studio-pro-2026/`;
const errors = [];
const failedReqs = [];
let browser;

try {
  try {
    browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
  } catch {
    browser = await chromium.launch({
      channel: "msedge",
      headless: true,
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
  }
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`PAGEERROR: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`CONSOLE: ${m.text()}`);
  });
  page.on("requestfailed", (r) => failedReqs.push(`${r.url()} -> ${r.failure()?.errorText}`));

  console.log(`Testing URL: ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => window.__pro2026?.studio?.workerReady === true && !document.getElementById("play-btn")?.disabled,
    { timeout: 90000 },
  );

  const report = await page.evaluate(async () => {
    const app = window.__pro2026;
    const studio = app.studio;
    const res = {};

    // 1. Verify 4 Real SF3 stems rendered
    res.sf3Stems = {
      keysLen: studio.rawStems.keysL?.length || 0,
      guitarLen: studio.rawStems.gtrL?.length || 0,
      stringsLen: studio.rawStems.strL?.length || 0,
      drumsAcousticLen: studio.rawStems.drmL?.length || 0,
    };

    // 2. Pillar 1: Demo Vocal Take + Auto-Tune + Harmony + Hum-to-Melody
    app.setDockTab("vocal");
    const take = studio.generateDemoVocalTake();
    studio.settings.vocalFx.harmonyMode = "thirdUp";
    studio.reprocessVocalAutoTune();
    const hum = studio.analyzeHumToMelody(take.id);
    res.vocal = {
      takes: studio.vocalTakes.length,
      hasCorrected: Boolean(take.correctedData?.length),
      hasHarmony: Boolean(take.harmonyData?.length),
      humNotes: hum?.notes?.length || 0,
      suggestedChords: hum?.suggestedChords?.map((c) => c.symbol) || [],
    };

    // 3. Pillar 2: Guitar Amp/Cab IR + User Audio Sample Import
    app.selectStem("guitar");
    await studio.updateSetting("guitarCab", "crunchMarshall");
    await studio.updateSetting("acousticDrumBlend", 0.5);
    const testWav = (await studio.renderExportWav({ layout: "2.0", bitDepth: 16, maxSeconds: 2.0 })).wavBytes;
    const sampleFile = new File([testWav], "demo-loop.wav", { type: "audio/wav" });
    const imp = await studio.importUserSample(sampleFile);
    res.sample = { name: imp.name, estBpm: imp.originalBpm, hasPeaks: Boolean(studio.stemPeaks.sample?.length) };

    // 4. Pillar 3: Arranger + Automation + Undo/Redo
    app.toggleArranger(true);
    app.toggleAutomation(true);
    await app.reloadWithOverrides({ timeSignature: "3/4", dropSilence: true, keyModulation: 2, grooveFeel: "laidback" }, "Test Arrange");
    const afterSig = app.getSong().meta.timeSignature;
    app.getSong().automation.filterCutoff = [{ time: 0, value: 1200 }, { time: 4, value: 19000 }];
    app.getSong().automation.fxPerformance = [{ time: 3, dur: 0.5, type: "tapeStop" }];

    await app.undo();
    const afterUndoSig = app.getSong().meta.timeSignature;
    await app.redo();
    const afterRedoSig = app.getSong().meta.timeSignature;
    res.arrangeUndo = { afterSig, afterUndoSig, afterRedoSig };

    // 5. Pillar 4: Parametric EQ + FX Rack + Mastering Preset + Reference A/B
    app.setDockTab("fxeq");
    const rack = studio.getStemFxRack("guitar").map((m) => ({ ...m, enabled: true }));
    studio.updateStemOverride("guitar", { fxRack: rack }, { requiresRebuild: true });
    await studio.updateSetting("masterPreset", "club");
    const refFile = new File([testWav], "ref-master.wav", { type: "audio/wav" });
    const refInfo = await studio.loadReferenceTrack(refFile);
    const abOn = studio.toggleReferenceAB(true);
    studio.toggleReferenceAB(false);
    res.mixing = { refLufs: refInfo.lufs, abToggled: abOn, guitarCab: studio.settings.guitarCab };

    // 6. Live Playback Check
    const chSec = app.getSong().meta.sections.find((s) => (s.id || "").includes("chorus"))?.startSec || 0;
    await studio.play(chSec);
    await new Promise((r) => setTimeout(r, 450));
    const meters = studio.getMasterMeters();
    const spec = new Uint8Array(64);
    studio.getSpectrumBytes(spec);
    const maxSpec = Math.max(...spec);
    studio.pause();
    res.liveAudio = { left: +meters.left.toFixed(3), right: +meters.right.toFixed(3), maxSpec };

    // 7. Pillar 5: Offline Render + Native Chrome decodeAudioData on MP3 & FLAC (16/24-bit) + ZIP + Video (.WebM)
    app.openExport();
    const off = await studio.renderExportAudio({ layout: "2.0", maxSeconds: 3.0, masterPreset: "spotify" });
    const coverCanvas = document.getElementById("exp-cover-canvas");
    const coverBytes = await app.canvasToJpegBytes(coverCanvas, 0.8);
    const meta = { title: "QA Test", artist: "Pro 2026", album: "QA", genre: "R&B", year: "2026", bpm: 112, key: "A Maj" };

    const mp3 = app.encodeMp3WithId3(off.channels, off.sampleRate, { kbps: 320, metadata: meta, coverBytes });
    const flac16 = app.encodeFlacLossless(off.channels, off.sampleRate, { bitDepth: 16, metadata: meta, coverBytes });
    const flac24 = app.encodeFlacLossless(off.channels, off.sampleRate, { bitDepth: 24, metadata: meta, coverBytes });
    const zip = app.createStemsZip({ "master.mp3": mp3, "master.flac": flac16, "cover.jpg": coverBytes });

    const decMp3 = await studio.ctx.decodeAudioData(mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength));
    const decFlac16 = await studio.ctx.decodeAudioData(flac16.buffer.slice(flac16.byteOffset, flac16.byteOffset + flac16.byteLength));
    const decFlac24 = await studio.ctx.decodeAudioData(flac24.buffer.slice(flac24.byteOffset, flac24.byteOffset + flac24.byteLength));

    const vid = await app.exportVisualizerVideo({
      studio,
      song: app.getSong(),
      coverCanvas,
      metadata: meta,
      aspect: "16:9",
      startSec: 0,
      durationSec: 3,
    });

    app.closeExport();
    res.exports = {
      masterLufs: off.stats.lufs,
      masterTp: off.stats.truePeakDb,
      clipCount: off.stats.clipCount,
      mp3DecodedSec: +decMp3.duration.toFixed(2),
      flac16DecodedSec: +decFlac16.duration.toFixed(2),
      flac24DecodedSec: +decFlac24.duration.toFixed(2),
      zipBytes: zip.length,
      videoBytes: vid.blob.size,
      videoMime: vid.mimeType,
    };

    // 8. Desktop Layout Overflow Check
    const desktopOverflows = {};
    for (const tab of ["mixer", "fxeq", "vocal", "spatial", "editor", "pads"]) {
      app.setDockTab(tab);
      await new Promise((r) => setTimeout(r, 50));
      desktopOverflows[tab] = document.documentElement.scrollWidth - window.innerWidth;
    }
    res.desktopOverflows = desktopOverflows;
    return res;
  });

  // 9. Mobile Responsive Check (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const mobileOverflows = await page.evaluate(async () => {
    const app = window.__pro2026;
    const out = {};
    for (const tab of ["mixer", "fxeq", "vocal", "spatial", "editor", "pads"]) {
      app.setDockTab(tab);
      await new Promise((r) => setTimeout(r, 50));
      out[tab] = document.documentElement.scrollWidth - window.innerWidth;
    }
    app.openExport();
    await new Promise((r) => setTimeout(r, 50));
    out.exportModal = document.documentElement.scrollWidth - window.innerWidth;
    app.closeExport();
    return out;
  });

  console.log(JSON.stringify({ report, mobileOverflows, errors, failedReqs }, null, 2));

  // Strict Assertions
  assert.equal(errors.length, 0, `Console/Page errors: ${errors.join("; ")}`);
  assert.equal(failedReqs.length, 0, `Failed requests: ${failedReqs.join("; ")}`);
  assert.ok(report.sf3Stems.keysLen > 48000, "SF3 Keys stem rendered");
  assert.ok(report.sf3Stems.guitarLen > 48000, "SF3 Guitar stem rendered");
  assert.ok(report.sf3Stems.stringsLen > 48000, "SF3 Strings stem rendered");
  assert.ok(report.sf3Stems.drumsAcousticLen > 48000, "SF3 Acoustic Drums stem rendered");
  assert.equal(report.vocal.takes, 1);
  assert.ok(report.vocal.hasCorrected && report.vocal.hasHarmony);
  assert.ok(report.vocal.humNotes >= 4);
  assert.ok(report.sample.hasPeaks);
  assert.equal(report.arrangeUndo.afterSig, "3/4");
  assert.equal(report.arrangeUndo.afterUndoSig, "4/4");
  assert.equal(report.arrangeUndo.afterRedoSig, "3/4");
  assert.equal(report.mixing.abToggled, true);
  assert.ok(report.liveAudio.left > 0.01 && report.liveAudio.maxSpec > 10, "Live audio output non-zero");
  assert.equal(report.exports.clipCount, 0);
  assert.ok(report.exports.mp3DecodedSec >= 2.8, "Chrome decoded MP3 cleanly");
  assert.ok(report.exports.flac16DecodedSec >= 2.9, "Chrome decoded 16-bit FLAC cleanly");
  assert.ok(report.exports.flac24DecodedSec >= 2.9, "Chrome decoded 24-bit FLAC cleanly");
  assert.ok(report.exports.zipBytes > 10000);
  assert.ok(report.exports.videoBytes > 10000, "Visualizer WebM video recorded");
  for (const [k, v] of Object.entries(report.desktopOverflows)) {
    assert.ok(v <= 1, `Desktop overflow on ${k}: ${v}px`);
  }
  for (const [k, v] of Object.entries(mobileOverflows)) {
    assert.ok(v <= 1, `Mobile overflow on ${k}: ${v}px`);
  }
  console.log("\n=== ALL E2E BROWSER ASSERTIONS PASSED! ===");
} finally {
  if (browser) await browser.close();
  if (srv) srv.kill();
}
