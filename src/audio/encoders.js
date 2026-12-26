// Release Audio Encoders & Packaging Engine:
// - MP3 Encoder (320 kbps via @breezystack/lamejs) + Spec-Compliant ID3v2.3 Metadata + Embedded APIC Cover Art
// - Pure-JS Lossless FLAC Encoder (fLaC + STREAMINFO + VORBIS_COMMENT + PICTURE + Verbatim Subframes + CRC-8/CRC-16)
// - 1-Click ZIP All Stems Packaging (via fflate)
// - Procedural 1080x1080 Studio Cover Art Generator

import { Mp3Encoder } from "@breezystack/lamejs";
import { zipSync } from "fflate";

/* ================= CRC-8 & CRC-16 FOR FLAC ================= */
const CRC8_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let b = 0; b < 8; b++) c = (c & 0x80) ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  CRC8_TABLE[i] = c;
}

const CRC16_TABLE = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i << 8;
  for (let b = 0; b < 8; b++) c = (c & 0x8000) ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
  CRC16_TABLE[i] = c;
}

function flacCrc8(bytes, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) crc = CRC8_TABLE[crc ^ bytes[i]];
  return crc;
}

function flacCrc16(bytes, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) crc = ((crc << 8) ^ CRC16_TABLE[((crc >> 8) ^ bytes[i]) & 0xff]) & 0xffff;
  return crc;
}

function encodeUtf8Number(val) {
  if (val < 0x80) return [val];
  if (val < 0x800) return [0xc0 | (val >> 6), 0x80 | (val & 0x3f)];
  if (val < 0x10000) return [0xe0 | (val >> 12), 0x80 | ((val >> 6) & 0x3f), 0x80 | (val & 0x3f)];
  if (val < 0x200000) return [0xf0 | (val >> 18), 0x80 | ((val >> 12) & 0x3f), 0x80 | ((val >> 6) & 0x3f), 0x80 | (val & 0x3f)];
  return [
    0xf8 | (val >>> 24),
    0x80 | ((val >>> 18) & 0x3f),
    0x80 | ((val >>> 12) & 0x3f),
    0x80 | ((val >>> 6) & 0x3f),
    0x80 | (val & 0x3f),
  ];
}

function concatUint8(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function u32be(v) {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function u32le(v) {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

/* ================= ID3v2.3 TAG BUILDER FOR MP3 ================= */
function encodeUtf16LeWithBom(str) {
  const s = String(str || "");
  const out = new Uint8Array(2 + s.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  return out;
}

function buildId3TextFrame(frameId, text) {
  if (!text) return new Uint8Array(0);
  const payload = encodeUtf16LeWithBom(text);
  const size = 1 + payload.length;
  const frame = new Uint8Array(10 + size);
  for (let i = 0; i < 4; i++) frame[i] = frameId.charCodeAt(i);
  frame[4] = (size >>> 24) & 0xff;
  frame[5] = (size >>> 16) & 0xff;
  frame[6] = (size >>> 8) & 0xff;
  frame[7] = size & 0xff;
  frame[10] = 0x01; // UTF-16 with BOM
  frame.set(payload, 11);
  return frame;
}

function buildId3ApicFrame(imageBytes, mime = "image/jpeg") {
  if (!imageBytes || !imageBytes.length) return new Uint8Array(0);
  const mimeBytes = new TextEncoder().encode(mime);
  // [encoding=0] [mime\0] [picType=3 Front Cover] [desc\0] [imageBytes]
  const bodySize = 1 + mimeBytes.length + 1 + 1 + 1 + imageBytes.length;
  const frame = new Uint8Array(10 + bodySize);
  frame[0] = 0x41; frame[1] = 0x50; frame[2] = 0x49; frame[3] = 0x43; // "APIC"
  frame[4] = (bodySize >>> 24) & 0xff;
  frame[5] = (bodySize >>> 16) & 0xff;
  frame[6] = (bodySize >>> 8) & 0xff;
  frame[7] = bodySize & 0xff;
  let p = 10;
  frame[p++] = 0x00;
  frame.set(mimeBytes, p); p += mimeBytes.length;
  frame[p++] = 0x00;
  frame[p++] = 0x03; // Front Cover
  frame[p++] = 0x00; // Empty desc
  frame.set(imageBytes, p);
  return frame;
}

export function buildId3v2Tag(metadata = {}, coverBytes = null, coverMime = "image/jpeg") {
  const frames = [
    buildId3TextFrame("TIT2", metadata.title || "Untitled"),
    buildId3TextFrame("TPE1", metadata.artist || "Music Studio Pro 2026"),
    buildId3TextFrame("TALB", metadata.album || "2026 Studio Sessions"),
    buildId3TextFrame("TCON", metadata.genre || "Electronic"),
    buildId3TextFrame("TYER", String(metadata.year || new Date().getFullYear())),
    buildId3TextFrame("TBPM", metadata.bpm ? String(Math.round(metadata.bpm)) : ""),
    buildId3TextFrame("TKEY", metadata.key || ""),
    coverBytes ? buildId3ApicFrame(coverBytes, coverMime) : new Uint8Array(0),
  ];
  const body = concatUint8(frames);
  const size = body.length;
  const header = new Uint8Array(10);
  header[0] = 0x49; header[1] = 0x44; header[2] = 0x33; // "ID3"
  header[3] = 3; // v2.3
  header[4] = 0;
  header[5] = 0;
  // Syncsafe 28-bit integer
  header[6] = (size >>> 21) & 0x7f;
  header[7] = (size >>> 14) & 0x7f;
  header[8] = (size >>> 7) & 0x7f;
  header[9] = size & 0x7f;
  return concatUint8([header, body]);
}

/**
 * Downmix multi-channel (5.1/7.1) to Stereo if needed for MP3 export
 */
function toStereoFloat(channels) {
  if (!channels || !channels.length) return [new Float32Array(0), new Float32Array(0)];
  if (channels.length === 1) return [channels[0], channels[0]];
  if (channels.length === 2) return [channels[0], channels[1]];
  const len = channels[0].length;
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const cMul = 0.707;
  for (let i = 0; i < len; i++) {
    let l = channels[0][i];
    let r = channels[1][i];
    if (channels[2]) { l += channels[2][i] * cMul; r += channels[2][i] * cMul; }
    if (channels[4]) l += channels[4][i] * 0.7;
    if (channels[5]) r += channels[5][i] * 0.7;
    if (channels[6]) l += channels[6][i] * 0.6;
    if (channels[7]) r += channels[7][i] * 0.6;
    L[i] = Math.max(-1, Math.min(1, l));
    R[i] = Math.max(-1, Math.min(1, r));
  }
  return [L, R];
}

/**
 * Encode Float32Array[] to High-Quality MP3 (up to 320 kbps) with ID3v2.3 + Cover Art
 */
export function encodeMp3WithId3(channels, sampleRate = 48000, { kbps = 320, metadata = {}, coverBytes = null, coverMime = "image/jpeg" } = {}) {
  const [L, R] = toStereoFloat(channels);
  const total = L.length;
  const encoder = new Mp3Encoder(2, sampleRate, kbps);
  const blockSize = 1152;
  const chunks = [];

  const id3 = buildId3v2Tag(metadata, coverBytes, coverMime);
  chunks.push(id3);

  const leftI16 = new Int16Array(blockSize);
  const rightI16 = new Int16Array(blockSize);

  for (let i = 0; i < total; i += blockSize) {
    const n = Math.min(blockSize, total - i);
    for (let k = 0; k < n; k++) {
      leftI16[k] = Math.max(-32768, Math.min(32767, Math.round(L[i + k] * 32767)));
      rightI16[k] = Math.max(-32768, Math.min(32767, Math.round(R[i + k] * 32767)));
    }
    const mp3buf = encoder.encodeBuffer(n === blockSize ? leftI16 : leftI16.subarray(0, n), n === blockSize ? rightI16 : rightI16.subarray(0, n));
    if (mp3buf && mp3buf.length) chunks.push(new Uint8Array(mp3buf));
  }
  const endBuf = encoder.flush();
  if (endBuf && endBuf.length) chunks.push(new Uint8Array(endBuf));

  return concatUint8(chunks);
}

/* ================= PURE-JS LOSSLESS FLAC ENCODER ================= */
function buildMetadataBlock(type, payload, isLast) {
  const len = payload.length;
  const out = new Uint8Array(4 + len);
  out[0] = (isLast ? 0x80 : 0x00) | (type & 0x7f);
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(payload, 4);
  return out;
}

function buildVorbisCommentPayload(metadata = {}) {
  const te = new TextEncoder();
  const vendor = te.encode("Music Studio Pro 2026 FLAC");
  const tags = [];
  if (metadata.title) tags.push(`TITLE=${metadata.title}`);
  if (metadata.artist) tags.push(`ARTIST=${metadata.artist}`);
  if (metadata.album) tags.push(`ALBUM=${metadata.album}`);
  if (metadata.genre) tags.push(`GENRE=${metadata.genre}`);
  if (metadata.year) tags.push(`DATE=${metadata.year}`);
  if (metadata.bpm) tags.push(`BPM=${Math.round(metadata.bpm)}`);
  if (metadata.key) tags.push(`INITIALKEY=${metadata.key}`);

  const parts = [new Uint8Array(u32le(vendor.length)), vendor, new Uint8Array(u32le(tags.length))];
  for (const t of tags) {
    const b = te.encode(t);
    parts.push(new Uint8Array(u32le(b.length)), b);
  }
  return concatUint8(parts);
}

function buildFlacPicturePayload(imageBytes, mime = "image/jpeg", width = 1080, height = 1080) {
  const te = new TextEncoder();
  const mimeBytes = te.encode(mime);
  const descBytes = te.encode("Cover");
  return concatUint8([
    new Uint8Array(u32be(3)), // Front Cover
    new Uint8Array(u32be(mimeBytes.length)),
    mimeBytes,
    new Uint8Array(u32be(descBytes.length)),
    descBytes,
    new Uint8Array(u32be(width)),
    new Uint8Array(u32be(height)),
    new Uint8Array(u32be(24)), // color depth
    new Uint8Array(u32be(0)), // non-indexed
    new Uint8Array(u32be(imageBytes.length)),
    imageBytes,
  ]);
}

/**
 * Pure-JS Spec-Compliant Lossless FLAC Encoder (16-bit or 24-bit, 1–8 channels, 48 kHz)
 * Embeds VORBIS_COMMENT metadata and optional PICTURE cover art block.
 */
export function encodeFlacLossless(channels, sampleRate = 48000, { bitDepth = 16, metadata = {}, coverBytes = null, coverMime = "image/jpeg" } = {}) {
  const numCh = Math.max(1, Math.min(8, channels.length));
  const totalSamples = channels[0]?.length || 0;
  const bps = bitDepth === 24 ? 24 : 16;
  const blockSize = 4096;
  const chunks = [];

  // 1. Magic "fLaC"
  chunks.push(new Uint8Array([0x66, 0x4c, 0x61, 0x43]));

  // 2. STREAMINFO (34 bytes)
  const si = new Uint8Array(34);
  const siView = new DataView(si.buffer);
  siView.setUint16(0, blockSize, false); // minBlockSize
  siView.setUint16(2, blockSize, false); // maxBlockSize
  // bytes 4..9: minFrameSize(24) = 0, maxFrameSize(24) = 0
  // bytes 10..17: sampleRate(20) | (numCh-1)(3) | (bps-1)(5) | totalSamples(36)
  const sr20 = sampleRate & 0xfffff;
  const ch3 = (numCh - 1) & 0x07;
  const bps5 = (bps - 1) & 0x1f;
  const tsHigh4 = Math.floor(totalSamples / 4294967296) & 0x0f;
  const tsLow32 = totalSamples >>> 0;
  si[10] = (sr20 >>> 12) & 0xff;
  si[11] = (sr20 >>> 4) & 0xff;
  si[12] = ((sr20 & 0x0f) << 4) | (ch3 << 1) | ((bps5 >>> 4) & 0x01);
  si[13] = ((bps5 & 0x0f) << 4) | tsHigh4;
  siView.setUint32(14, tsLow32, false);
  // bytes 18..33: MD5 (zeros = valid unset MD5 per FLAC specification)

  const hasCover = Boolean(coverBytes && coverBytes.length > 0);
  chunks.push(buildMetadataBlock(0, si, false));
  chunks.push(buildMetadataBlock(4, buildVorbisCommentPayload(metadata), !hasCover));
  if (hasCover) {
    chunks.push(buildMetadataBlock(6, buildFlacPicturePayload(coverBytes, coverMime), true));
  }

  // 3. Audio Frames
  const srCode =
    sampleRate === 48000
      ? 0x0a
      : sampleRate === 44100
        ? 0x09
        : sampleRate <= 65535
          ? 0x0d
          : sampleRate % 10 === 0 && sampleRate / 10 <= 65535
            ? 0x0e
            : 0x00;
  const bpsCode = bps === 24 ? 0x06 : 0x04;
  const chCode = (numCh - 1) & 0x0f;
  const bytesPerSample = bps === 24 ? 3 : 2;
  const scale = bps === 24 ? 8388607 : 32767;

  let frameIndex = 0;
  for (let offset = 0; offset < totalSamples; offset += blockSize) {
    const n = Math.min(blockSize, totalSamples - offset);
    const isStandardBlock = n === 4096;
    const bsCode = isStandardBlock ? 0x0c : 0x07; // 0x0c = 4096, 0x07 = 16-bit (bs-1)

    const utf8FrameNo = encodeUtf8Number(frameIndex);
    const hasExtraSr = srCode === 0x0d || srCode === 0x0e;
    const headerMax = 4 + utf8FrameNo.length + (isStandardBlock ? 0 : 2) + (hasExtraSr ? 2 : 0) + 1;
    const subframesLen = numCh * (1 + n * bytesPerSample);
    const frameBuf = new Uint8Array(headerMax + subframesLen + 2);

    let p = 0;
    frameBuf[p++] = 0xff;
    frameBuf[p++] = 0xf8; // fixed blocksize sync
    frameBuf[p++] = (bsCode << 4) | srCode;
    frameBuf[p++] = (chCode << 4) | (bpsCode << 1);
    for (const b of utf8FrameNo) frameBuf[p++] = b;
    if (!isStandardBlock) {
      const bm1 = n - 1;
      frameBuf[p++] = (bm1 >>> 8) & 0xff;
      frameBuf[p++] = bm1 & 0xff;
    }
    if (srCode === 0x0d) {
      frameBuf[p++] = (sampleRate >>> 8) & 0xff;
      frameBuf[p++] = sampleRate & 0xff;
    } else if (srCode === 0x0e) {
      const srDiv10 = Math.round(sampleRate / 10);
      frameBuf[p++] = (srDiv10 >>> 8) & 0xff;
      frameBuf[p++] = srDiv10 & 0xff;
    }
    frameBuf[p] = flacCrc8(frameBuf, 0, p);
    p++;

    // Verbatim Subframes (1 byte header 0x02 + n signed big-endian samples)
    for (let c = 0; c < numCh; c++) {
      frameBuf[p++] = 0x02; // 0 (pad) | 000001 (VERBATIM) | 0 (no wasted bits)
      const chData = channels[c];
      if (bps === 24) {
        for (let i = 0; i < n; i++) {
          const clamped = Math.max(-0.9999998, Math.min(0.9999998, chData[offset + i]));
          let v = Math.round(clamped * scale);
          if (v < 0) v += 0x1000000;
          frameBuf[p++] = (v >>> 16) & 0xff;
          frameBuf[p++] = (v >>> 8) & 0xff;
          frameBuf[p++] = v & 0xff;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const clamped = Math.max(-1, Math.min(1, chData[offset + i]));
          let v = Math.round(clamped * scale);
          if (v < 0) v += 0x10000;
          frameBuf[p++] = (v >>> 8) & 0xff;
          frameBuf[p++] = v & 0xff;
        }
      }
    }

    const crc16 = flacCrc16(frameBuf, 0, p);
    frameBuf[p++] = (crc16 >>> 8) & 0xff;
    frameBuf[p++] = crc16 & 0xff;

    chunks.push(p === frameBuf.length ? frameBuf : frameBuf.subarray(0, p));
    frameIndex++;
  }

  return concatUint8(chunks);
}

/**
 * 1-Click ZIP All Stems Packaging (fflate.zipSync — zero compression on WAV for speed, deflate on JSON/MIDI)
 * @param {Record<string, Uint8Array>} filesMap
 */
export function createStemsZip(filesMap) {
  const entries = {};
  for (const [name, data] of Object.entries(filesMap)) {
    const isRawAudio = /\.(wav|flac|mp3|jpg|png)$/i.test(name);
    entries[name] = [data instanceof Uint8Array ? data : new Uint8Array(data), { level: isRawAudio ? 0 : 6 }];
  }
  return zipSync(entries);
}

/**
 * Render High-Res 1080x1080 Studio Cover Art on a Canvas (uses custom uploaded image or procedural studio design)
 */
export function drawStudioCoverArt(canvas, metadata = {}, customImage = null) {
  const size = canvas.width || 1080;
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");

  const accent = metadata.accent || "#f97316";
  const title = metadata.title || "Music Studio Pro 2026";
  const artist = metadata.artist || "Studio Artist";
  const sub = `${metadata.genre || "2026 Studio"} · ${metadata.bpm || 112} BPM · ${metadata.key || "A Maj"}`;

  if (customImage) {
    // Center-crop custom image cleanly
    const scale = Math.max(size / customImage.width, size / customImage.height);
    const sw = customImage.width * scale;
    const sh = customImage.height * scale;
    g.drawImage(customImage, (size - sw) / 2, (size - sh) / 2, sw, sh);
    const ov = g.createLinearGradient(0, size * 0.52, 0, size);
    ov.addColorStop(0, "rgba(8,9,13,0)");
    ov.addColorStop(1, "rgba(8,9,13,0.88)");
    g.fillStyle = ov;
    g.fillRect(0, 0, size, size);
  } else {
    // Procedural high-contrast studio album artwork
    const bg = g.createLinearGradient(0, 0, size, size);
    bg.addColorStop(0, "#0b0f1c");
    bg.addColorStop(0.55, "#151a2e");
    bg.addColorStop(1, "#090b12");
    g.fillStyle = bg;
    g.fillRect(0, 0, size, size);

    // Radial neon aura
    const rad = g.createRadialGradient(size * 0.5, size * 0.42, size * 0.04, size * 0.5, size * 0.42, size * 0.48);
    rad.addColorStop(0, accent);
    rad.addColorStop(0.45, `${accent}44`);
    rad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = rad;
    g.fillRect(0, 0, size, size);

    // Geometric Vinyl / Atmos Concentric Rings
    g.strokeStyle = "rgba(255,255,255,0.16)";
    g.lineWidth = Math.max(2, size * 0.003);
    for (let i = 1; i <= 6; i++) {
      g.beginPath();
      g.arc(size * 0.5, size * 0.42, size * (0.07 + i * 0.048), 0, Math.PI * 2);
      g.stroke();
    }

    // Stylized Waveform Bars
    const bars = 42;
    const bw = (size * 0.68) / bars;
    const bx0 = size * 0.16;
    const by0 = size * 0.42;
    for (let i = 0; i < bars; i++) {
      const env = Math.sin((i / (bars - 1)) * Math.PI);
      const h = (0.06 + Math.abs(Math.sin(i * 0.85 + 1.1)) * 0.19) * size * (0.35 + env * 0.75);
      g.fillStyle = i % 3 === 0 ? "#ffffff" : accent;
      g.globalAlpha = 0.75;
      g.fillRect(bx0 + i * bw, by0 - h / 2, bw * 0.62, h);
    }
    g.globalAlpha = 1;
  }

  // Typography
  g.fillStyle = "rgba(255,255,255,0.68)";
  g.font = `700 ${Math.round(size * 0.026)}px system-ui, sans-serif`;
  g.fillText("MUSIC STUDIO PRO 2026 · 48kHz HI-RES", size * 0.07, size * 0.09);

  g.fillStyle = "#ffffff";
  g.font = `800 ${Math.round(size * 0.064)}px system-ui, sans-serif`;
  g.fillText(title.slice(0, 26), size * 0.07, size * 0.83);

  g.fillStyle = accent;
  g.font = `700 ${Math.round(size * 0.038)}px system-ui, sans-serif`;
  g.fillText(artist.slice(0, 34), size * 0.07, size * 0.895);

  g.fillStyle = "rgba(226,232,240,0.75)";
  g.font = `600 ${Math.round(size * 0.026)}px monospace`;
  g.fillText(sub.slice(0, 44), size * 0.07, size * 0.945);

  return canvas;
}

export async function canvasToJpegBytes(canvas, quality = 0.86) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}
