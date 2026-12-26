// Web Worker สำหรับเรนเดอร์สเต็มเครื่องดนตรีจริง 3 ชิ้น (Keys + Guitar + Strings/Choir) ที่ 48,000 Hz นอก main thread
// พร้อมคำนวณ waveform peak envelopes 600 buckets เพื่อให้ Timeline วาดคลื่นเสียงจริงลื่น 60 fps
import { BasicMIDI, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer } from "spessasynth_core";

const SR = 48000;
const QUANTUM = 128;
const PEAK_BUCKETS = 600;
let soundBank = null;

function computePeaks(L, R, buckets = PEAK_BUCKETS) {
  const out = new Float32Array(buckets);
  const len = Math.min(L.length, R.length);
  if (!len) return out;
  const step = len / buckets;
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(len, Math.max(start + 1, Math.floor((b + 1) * step)));
    let peak = 0;
    const stride = Math.max(1, Math.floor((end - start) / 48));
    for (let i = start; i < end; i += stride) {
      const v = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (v > peak) peak = v;
    }
    out[b] = peak;
  }
  return out;
}

async function renderMidiStem(midiBytes, durationSec) {
  if (!midiBytes || !midiBytes.byteLength) {
    const empty = new Float32Array(Math.ceil(durationSec * SR));
    return [empty, empty.slice()];
  }
  const proc = new SpessaSynthProcessor(SR);
  await proc.ready;
  proc.soundBankManager.addSoundBank(soundBank, "main");
  const midi = BasicMIDI.fromArrayBuffer(midiBytes.slice().buffer);
  const seq = new SpessaSynthSequencer(proc);
  seq.loopCount = 0;
  seq.skipToFirstNoteOn = false;
  seq.loadNewSongList([midi]);
  seq.play();

  const totalSamples = Math.ceil(durationSec * SR);
  const L = new Float32Array(totalSamples);
  const R = new Float32Array(totalSamples);
  let filled = 0;
  while (filled < totalSamples) {
    seq.processTick();
    const n = Math.min(QUANTUM, totalSamples - filled);
    proc.process(L, R, filled, n);
    filled += n;
  }
  return [L, R];
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === "init") {
      const sf3Url = msg.sf3Url || new URL("../assets/MuseScore_General.sf3", import.meta.url).href;
      const CACHE_NAME = "ms-pro-2026-sf3-v1";
      let arrayBuf = null;

      try {
        if (typeof caches !== "undefined") {
          const cache = await caches.open(CACHE_NAME);
          const cached = await cache.match(sf3Url);
          if (cached && cached.ok) {
            arrayBuf = await cached.arrayBuffer();
            self.postMessage({ type: "progress", pct: 92, bytes: arrayBuf.byteLength });
          }
        }
      } catch {
        // ข้าม cache ถ้าเบราว์เซอร์จำกัดสิทธิ์
      }

      if (!arrayBuf) {
        const resp = await fetch(sf3Url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const total = Number(resp.headers.get("content-length")) || 39_900_972;
        const reader = resp.body?.getReader();
        if (reader) {
          let got = 0;
          const chunks = [];
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got += value.byteLength;
            self.postMessage({ type: "progress", pct: Math.min(92, Math.round((got / total) * 92)), bytes: got });
          }
          const merged = new Uint8Array(got);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          arrayBuf = merged.buffer;
        } else {
          arrayBuf = await resp.arrayBuffer();
          self.postMessage({ type: "progress", pct: 92, bytes: arrayBuf.byteLength });
        }

        try {
          if (typeof caches !== "undefined" && arrayBuf.byteLength > 1_000_000) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(
              sf3Url,
              new Response(arrayBuf.slice(0), {
                headers: { "content-type": "application/octet-stream", "content-length": String(arrayBuf.byteLength) },
              }),
            );
          }
        } catch {
          // ข้ามถ้าพื้นที่เก็บเต็มหรือใช้โหมดส่วนตัว
        }
      }

      soundBank = SoundBankLoader.fromArrayBuffer(arrayBuf);
      self.postMessage({ type: "ready", sampleRate: SR });
    } else if (msg.type === "renderStems") {
      if (!soundBank) throw new Error("SoundBank ยังไม่พร้อมใน Worker");
      const [keysL, keysR] = await renderMidiStem(msg.keysMidiBytes, msg.durationSec);
      const [gtrL, gtrR] = await renderMidiStem(msg.guitarMidiBytes, msg.durationSec);
      const [strL, strR] = await renderMidiStem(msg.stringsMidiBytes, msg.durationSec);
      const [drmL, drmR] = msg.drumsMidiBytes
        ? await renderMidiStem(msg.drumsMidiBytes, msg.durationSec)
        : [new Float32Array(0), new Float32Array(0)];
      const keysPeaks = computePeaks(keysL, keysR);
      const gtrPeaks = computePeaks(gtrL, gtrR);
      const strPeaks = computePeaks(strL, strR);
      const drmPeaks = computePeaks(drmL, drmR);

      self.postMessage(
        {
          type: "stems",
          jobId: msg.jobId,
          sampleRate: SR,
          keysL: keysL.buffer,
          keysR: keysR.buffer,
          gtrL: gtrL.buffer,
          gtrR: gtrR.buffer,
          strL: strL.buffer,
          strR: strR.buffer,
          drmL: drmL.buffer,
          drmR: drmR.buffer,
          peaks: {
            keys: keysPeaks.buffer,
            guitar: gtrPeaks.buffer,
            strings: strPeaks.buffer,
            drumsAcoustic: drmPeaks.buffer,
          },
        },
        [
          keysL.buffer,
          keysR.buffer,
          gtrL.buffer,
          gtrR.buffer,
          strL.buffer,
          strR.buffer,
          drmL.buffer,
          drmR.buffer,
          keysPeaks.buffer,
          gtrPeaks.buffer,
          strPeaks.buffer,
          drmPeaks.buffer,
        ],
      );
    }
  } catch (err) {
    self.postMessage({ type: "error", jobId: msg?.jobId, message: err?.message || String(err) });
  }
};
