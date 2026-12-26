// Audio-Reactive Visualizer Video Exporter (.WebM)
// Supports 16:9 (YouTube 1280x720), 1:1 (Square 1080x1080), and 9:16 (Reels/TikTok 720x1280)

export const VIDEO_ASPECTS = {
  "16:9": { width: 1280, height: 720, label: "16:9 YouTube (1280×720)" },
  "1:1": { width: 1080, height: 1080, label: "1:1 Square Feed (1080×1080)" },
  "9:16": { width: 720, height: 1280, label: "9:16 TikTok / Reels (720×1280)" },
};

/**
 * Record an audio-reactive music visualizer video (.WebM) synced to live studio playback
 */
export async function exportVisualizerVideo({
  studio,
  song,
  coverCanvas = null,
  metadata = {},
  aspect = "16:9",
  startSec = 0,
  durationSec = 15,
  onProgress = () => {},
}) {
  if (!studio?.ctx || !song) throw new Error("Studio audio engine is not ready");
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not supported in this browser");

  const dims = VIDEO_ASPECTS[aspect] || VIDEO_ASPECTS["16:9"];
  const canvas = document.createElement("canvas");
  canvas.width = dims.width;
  canvas.height = dims.height;
  const g = canvas.getContext("2d");

  const actualDur = Math.max(3, Math.min(song.meta.durationSec - startSec, durationSec));
  const accent = metadata.accent || song.meta.genreAccent || "#f97316";
  const title = metadata.title || song.meta.title || "Music Studio Pro 2026";
  const artist = metadata.artist || "Music Studio Pro 2026";

  // Ensure audio playback starts at startSec and taps into MediaStreamDestination
  const wasLoop = studio.loop;
  studio.loop = false;
  await studio.play(startSec);

  const dest = studio.ctx.createMediaStreamDestination();
  const masterNode = studio.activeGraph?.masterOut;
  if (masterNode) masterNode.connect(dest);

  const videoStream = canvas.captureStream(30);
  const combined = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeCandidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
  const recorder = new MediaRecorder(combined, mimeType ? { mimeType, videoBitsPerSecond: 3_500_000, audioBitsPerSecond: 192_000 } : undefined);
  const chunks = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const freq = new Uint8Array(128);
  const startedAt = performance.now();
  let stopped = false;

  const drawFrame = () => {
    const elapsed = (performance.now() - startedAt) / 1000;
    const progress = Math.min(1, elapsed / actualDur);
    onProgress({ pct: Math.round(progress * 100), elapsed, total: actualDur });

    studio.getSpectrumBytes(freq);
    let bassEnergy = 0;
    for (let i = 0; i < 8; i++) bassEnergy += freq[i] / 255;
    bassEnergy /= 8;

    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = aspect === "9:16" ? h * 0.42 : h * 0.46;

    // Deep studio background
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, "#07090f");
    bg.addColorStop(0.5, "#111629");
    bg.addColorStop(1, "#07090f");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    // Bass-reactive radial aura
    const auraR = Math.min(w, h) * (0.26 + bassEnergy * 0.16);
    const rad = g.createRadialGradient(cx, cy, auraR * 0.15, cx, cy, auraR * 1.45);
    rad.addColorStop(0, `${accent}aa`);
    rad.addColorStop(0.5, `${accent}33`);
    rad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = rad;
    g.fillRect(0, 0, w, h);

    // Circular radial audio spectrum around cover art
    const ringR = Math.min(w, h) * 0.205;
    const bars = 64;
    for (let i = 0; i < bars; i++) {
      const ang = (i / bars) * Math.PI * 2 - Math.PI / 2;
      const v = freq[(i * 2) % freq.length] / 255;
      const len = 8 + v * Math.min(w, h) * 0.12;
      const x1 = cx + Math.cos(ang) * ringR;
      const y1 = cy + Math.sin(ang) * ringR;
      const x2 = cx + Math.cos(ang) * (ringR + len);
      const y2 = cy + Math.sin(ang) * (ringR + len);
      g.strokeStyle = i % 2 === 0 ? accent : "#38bdf8";
      g.lineWidth = Math.max(3, Math.min(w, h) * 0.0055);
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    }

    // Center Cover Art Disc
    const discR = ringR * (0.86 + bassEnergy * 0.045);
    g.save();
    g.beginPath();
    g.arc(cx, cy, discR, 0, Math.PI * 2);
    g.clip();
    if (coverCanvas) {
      g.drawImage(coverCanvas, cx - discR, cy - discR, discR * 2, discR * 2);
    } else {
      g.fillStyle = "#181d2e";
      g.fillRect(cx - discR, cy - discR, discR * 2, discR * 2);
    }
    g.restore();
    g.strokeStyle = "rgba(255,255,255,0.4)";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, discR, 0, Math.PI * 2);
    g.stroke();

    // Bottom mirrored bar spectrum
    const botBars = 48;
    const barW = (w * 0.8) / botBars;
    const startX = w * 0.1;
    const baseY = h * 0.88;
    for (let i = 0; i < botBars; i++) {
      const v = freq[i] / 255;
      const bh = Math.max(4, v * h * 0.09);
      g.fillStyle = i % 3 === 0 ? "#ffffff" : accent;
      g.globalAlpha = 0.72;
      g.fillRect(startX + i * barW, baseY - bh, barW * 0.65, bh);
    }
    g.globalAlpha = 1;

    // Typography & Live Section / Chord Pill
    const songT = startSec + elapsed;
    let curSec = song.meta.sections[0];
    for (const s of song.meta.sections) if (songT >= s.startSec) curSec = s;
    let curCh = song.meta.chords[0];
    for (const c of song.meta.chords) if (songT >= c.startSec) curCh = c;

    g.textAlign = "center";
    g.fillStyle = "#ffffff";
    g.font = `800 ${Math.round(Math.min(w, h) * 0.045)}px system-ui, sans-serif`;
    g.fillText(title.slice(0, 32), cx, h * 0.76);

    g.fillStyle = accent;
    g.font = `700 ${Math.round(Math.min(w, h) * 0.026)}px system-ui, sans-serif`;
    g.fillText(`${artist}  ·  ${curSec?.shortLabel || ""}  ·  ${curCh?.symbol || ""}`, cx, h * 0.805);

    // Progress Bar
    g.fillStyle = "rgba(255,255,255,0.14)";
    g.fillRect(w * 0.1, h * 0.92, w * 0.8, 6);
    g.fillStyle = accent;
    g.fillRect(w * 0.1, h * 0.92, w * 0.8 * progress, 6);
    g.textAlign = "left";

    if (!stopped && elapsed < actualDur) {
      requestAnimationFrame(drawFrame);
    }
  };

  return new Promise((resolve, reject) => {
    recorder.onerror = (err) => {
      stopped = true;
      studio.loop = wasLoop;
      reject(err?.error || new Error("Video recorder error"));
    };
    recorder.onstop = () => {
      stopped = true;
      if (masterNode) {
        try { masterNode.disconnect(dest); } catch {}
      }
      studio.pause();
      studio.loop = wasLoop;
      onProgress({ pct: 100, elapsed: actualDur, total: actualDur });
      const blob = new Blob(chunks, { type: mimeType || "video/webm" });
      resolve({ blob, mimeType: mimeType || "video/webm", durationSec: actualDur });
    };

    recorder.start(250);
    drawFrame();
    setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop();
    }, Math.round(actualDur * 1000) + 120);
  });
}
