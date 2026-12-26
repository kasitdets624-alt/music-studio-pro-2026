// ตัวเข้ารหัส WAV ความละเอียดสูง (48 kHz · 16/24/32-bit · 2.0 / Binaural / 5.1 / 7.1 Surround) ตามมาตรฐาน WAVE_FORMAT_EXTENSIBLE
// และตัววัดคุณภาพเสียง (LUFS, True Peak, Stereo Correlation, <130Hz Mono, Per-Channel RMS)

export const LAYOUT_SPECS = {
  "2.0": { id: "2.0", label: "2.0 Stereo (Mid/Side)", channels: 2, mask: 0x00000003, names: ["FL", "FR"] },
  binaural: { id: "binaural", label: "3D Binaural (Atmos Headphones)", channels: 2, mask: 0x00000003, names: ["L(HRTF)", "R(HRTF)"] },
  "5.1": { id: "5.1", label: "5.1 Surround (SMPTE)", channels: 6, mask: 0x0000003f, names: ["FL", "FR", "FC", "LFE", "SL", "SR"] },
  "7.1": { id: "7.1", label: "7.1 Surround / Atmos Bed", channels: 8, mask: 0x0000063f, names: ["FL", "FR", "FC", "LFE", "BL", "BR", "SL", "SR"] },
};

const KSDATAFORMAT_SUBTYPE_PCM = [0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
const KSDATAFORMAT_SUBTYPE_FLOAT = [0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];

/** คำนวณ Bitrate (kbps) ตาม Sample Rate / Bit Depth / Layout */
export function calcBitrateKbps(sampleRate = 48000, bitDepth = 24, layout = "2.0") {
  const ch = (LAYOUT_SPECS[layout] || LAYOUT_SPECS["2.0"]).channels;
  return Math.round((sampleRate * bitDepth * ch) / 1000);
}

/**
 * เข้ารหัส Float32Array[] เป็นไฟล์ WAV มาตรฐาน WAVE_FORMAT_EXTENSIBLE (รองรับ 2.0, 5.1, 7.1 ที่ 16/24/32-bit)
 * @param {Float32Array[]} channels
 * @param {number} sampleRate
 * @param {{ bitDepth?: 16|24|32, layout?: "2.0"|"binaural"|"5.1"|"7.1" }} opts
 */
export function encodeWaveExtensible(channels, sampleRate = 48000, { bitDepth = 24, layout = "2.0" } = {}) {
  const spec = LAYOUT_SPECS[layout] || LAYOUT_SPECS["2.0"];
  const numCh = channels.length;
  const frames = channels[0]?.length || 0;
  const bytesPerSample = bitDepth === 32 ? 4 : bitDepth === 24 ? 3 : 2;
  const blockAlign = numCh * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = frames * blockAlign;

  // WAVE_FORMAT_EXTENSIBLE: fmt chunk = 40 bytes -> header = 12 (RIFF) + 8 + 40 (fmt) + 8 (data) = 68 bytes
  const headerBytes = 68;
  const buf = new ArrayBuffer(headerBytes + dataBytes);
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);

  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i);
  };

  writeStr(0, "RIFF");
  view.setUint32(4, headerBytes - 8 + dataBytes, true);
  writeStr(8, "WAVE");

  writeStr(12, "fmt ");
  view.setUint32(16, 40, true); // fmt size
  view.setUint16(20, 0xfffe, true); // WAVE_FORMAT_EXTENSIBLE
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  view.setUint16(36, 22, true); // cbSize
  view.setUint16(38, bitDepth, true); // wValidBitsPerSample
  view.setUint32(40, spec.mask >>> 0, true); // dwChannelMask
  const guid = bitDepth === 32 ? KSDATAFORMAT_SUBTYPE_FLOAT : KSDATAFORMAT_SUBTYPE_PCM;
  for (let i = 0; i < 16; i++) u8[44 + i] = guid[i];

  writeStr(60, "data");
  view.setUint32(64, dataBytes, true);

  let pos = headerBytes;
  if (bitDepth === 32) {
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        view.setFloat32(pos, s, true);
        pos += 4;
      }
    }
  } else if (bitDepth === 24) {
    const scale = 8388607; // 2^23 - 1
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        const clamped = Math.max(-0.9999998, Math.min(0.9999998, channels[c][i]));
        let v = Math.round(clamped * scale);
        if (v < 0) v += 0x1000000;
        u8[pos] = v & 0xff;
        u8[pos + 1] = (v >> 8) & 0xff;
        u8[pos + 2] = (v >> 16) & 0xff;
        pos += 3;
      }
    }
  } else {
    const scale = 32767;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        const clamped = Math.max(-1, Math.min(1, channels[c][i]));
        view.setInt16(pos, Math.round(clamped * scale), true);
        pos += 2;
      }
    }
  }
  return u8;
}

/** ตรวจ Header ของไฟล์ WAVE_FORMAT_EXTENSIBLE (ใช้ในเทสต์/QA) */
export function parseWaveHeader(u8) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const riff = String.fromCharCode(...u8.slice(0, 4));
  const wave = String.fromCharCode(...u8.slice(8, 12));
  const formatTag = view.getUint16(20, true);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitDepth = view.getUint16(34, true);
  const channelMask = view.getUint32(40, true);
  const subFormatTag = view.getUint16(44, true);
  const dataSize = view.getUint32(64, true);
  return { riff, wave, formatTag, channels, sampleRate, bitDepth, channelMask, subFormatTag, dataSize };
}

/** วัดคุณภาพเสียงมาสเตอร์ริง: Peak, 4x True Peak, Integrated RMS/LUFS, Stereo Corr, Low-End Mono Corr, Per-Channel RMS */
export function measureMasteringStats(channels, sampleRate = 48000) {
  const numCh = channels.length;
  const len = channels[0]?.length || 0;
  if (!numCh || !len) return null;

  let peak = 0;
  let truePeak = 0;
  let clipCount = 0;
  const chRmsDb = [];

  for (let c = 0; c < numCh; c++) {
    const d = channels[c];
    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const s = d[i];
      const a = Math.abs(s);
      if (a > peak) peak = a;
      if (a >= 0.999) clipCount++;
      sumSq += s * s;
      // 4x linear/cubic true peak approximation
      if (i > 0 && i < len - 2) {
        const s0 = d[i - 1];
        const s1 = s;
        const s2 = d[i + 1];
        const s3 = d[i + 2];
        for (const t of [0.25, 0.5, 0.75]) {
          const a0 = s3 - s2 - s0 + s1;
          const a1 = s0 - s1 - a0;
          const a2 = s2 - s0;
          const interp = Math.abs(a0 * t * t * t + a1 * t * t + a2 * t + s1);
          if (interp > truePeak) truePeak = interp;
        }
      }
    }
    chRmsDb.push(+(10 * Math.log10(sumSq / len + 1e-24)).toFixed(2));
  }

  // K-weighting biquad approximation for ITU-R BS.1770 LUFS (Stage 1 shelf + Stage 2 HPF on L/R or FL/FR/FC/SL/SR)
  const activeIdxs = numCh >= 6 ? [0, 1, 2, 4, 5] : [0, 1];
  let weightedSum = 0;
  const alphaHp = Math.exp((-2 * Math.PI * 60) / sampleRate);
  for (const idx of activeIdxs) {
    if (idx >= numCh) continue;
    const d = channels[idx];
    const w = numCh >= 6 && (idx === 4 || idx === 5) ? 1.41 : 1.0;
    let prevX = 0;
    let prevY = 0;
    let lpState = 0;
    const alphaLp = Math.exp((-2 * Math.PI * 1600) / sampleRate);
    for (let i = 0; i < len; i++) {
      const x = d[i];
      const hp = alphaHp * (prevY + x - prevX);
      prevX = x;
      prevY = hp;
      // High-shelf boost ~+4dB >1.6kHz (K-weighting high end)
      lpState = alphaLp * lpState + (1 - alphaLp) * hp;
      const hiBoost = hp + 0.58 * (hp - lpState);
      weightedSum += w * hiBoost * hiBoost;
    }
  }
  const meanSquare = weightedSum / (len * activeIdxs.length);
  const approxLufs = +(-0.691 + 10 * Math.log10(meanSquare + 1e-24)).toFixed(2);

  // Stereo correlation (L/R or FL/FR) + Low-end (<130 Hz) mono correlation
  let sumL2 = 0;
  let sumR2 = 0;
  let sumLR = 0;
  let loL2 = 0;
  let loR2 = 0;
  let loLR = 0;
  if (numCh >= 2) {
    const L = channels[0];
    const R = channels[1];
    const alpha130 = 1 - Math.exp((-2 * Math.PI * 130) / sampleRate);
    const lpL = [0, 0, 0, 0];
    const lpR = [0, 0, 0, 0];
    for (let i = 0; i < len; i++) {
      let xl = L[i];
      let xr = R[i];
      sumL2 += xl * xl;
      sumR2 += xr * xr;
      sumLR += xl * xr;
      // 4-pole (-24 dB/oct) low-pass at 130 Hz so mid-range stereo instruments don't falsely skew sub mono check
      for (let k = 0; k < 4; k++) {
        lpL[k] += alpha130 * (xl - lpL[k]);
        xl = lpL[k];
        lpR[k] += alpha130 * (xr - lpR[k]);
        xr = lpR[k];
      }
      loL2 += xl * xl;
      loR2 += xr * xr;
      loLR += xl * xr;
    }
  }
  const stereoCorr = numCh >= 2 ? +(sumLR / (Math.sqrt(sumL2 * sumR2) + 1e-24)).toFixed(3) : 1;
  const lowEndCorr = numCh >= 2 ? +(loLR / (Math.sqrt(loL2 * loR2) + 1e-24)).toFixed(3) : 1;

  return {
    sampleRate,
    channels: numCh,
    lufs: approxLufs,
    peakDb: +(20 * Math.log10(peak + 1e-12)).toFixed(2),
    truePeakDb: +(20 * Math.log10(Math.max(peak, truePeak) + 1e-12)).toFixed(2),
    clipCount,
    stereoCorr,
    lowEndCorr,
    chRmsDb,
  };
}
