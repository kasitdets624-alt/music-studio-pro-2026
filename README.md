# Music Studio Pro 2026

เว็บสตูดิโอทำเพลง (Multitrack Web DAW) ความละเอียดสูง **48 kHz / 24-bit** พร้อมระบบเสียง **3D Binaural (Atmos Headphones) / 5.1 / 7.1 Surround** และเครื่องดนตรีจริง 3 สเต็มจาก `MuseScore_General.sf3`

- **Live Site (GitHub Pages):** https://kasitdets624-alt.github.io/music-studio-pro-2026/
- **Repository:** https://github.com/kasitdets624-alt/music-studio-pro-2026

## ฟีเจอร์หลัก (Complete Pro Web DAW Edition)
- **8 แนวเพลงร่วมสมัย 2026 + เครื่องดนตรีไทย/โลก:** Modern R&B, Modern T-Pop, Afrobeats Pop, UK Garage / 2-Step, Future Synthpop, Dark Melodic Trap, Spatial Lo-Fi, Cinematic Atmos พร้อม SF3 4 สเต็มจริง (`Keys`, `Guitar`, `Strings/Choir`, `Acoustic Drum Kit`) และเสียงเครื่องดนตรีไทย (ระนาดเอก, ฆ้องวง, โปงลาง, พิณอีสาน, จะเข้/ขิม, ซอด้วง, ขลุ่ยเพียงออ)
- **1. Vocals & Mic Recording:** อัดไมโครโฟนลงไทม์ไลน์ (Monitoring, Count-in, Metronome, Take Lanes / Comping, และ Demo Vocal Take), Vocal FX Chain (TD-PSOLA Auto-Tune ล็อกคีย์เพลง, De-Esser, Vocal Compressor, Stereo Doubler & Diatonic Harmony, Reverb Throw), และ **Hum-to-Melody** (แปลงเสียงฮัมเป็น MIDI + แนะนำคอร์ดอัตโนมัติ)
- **2. Sound Realism & Humanization:** กลองจริง SF3 Acoustic Kit Blend + Round-Robin / Velocity-Layered DSP, Electric Guitar Amp & Cabinet IR (Twin / Crunch / Jazz / High-Gain), Micro-Timing Groove Humanization (`Tight`, `Push`, `Laid-Back`, `Dilla`), และนำเข้าไฟล์เสียง `.WAV` / `.MP3` ลงไทม์ไลน์ (Drag & Drop + ตรวจจับ BPM และซิงก์ BPM/Key อัตโนมัติ)
- **3. Arrangement & Automation:** Timeline Automation Lanes (`Filter Cutoff`, `Reverb Throw`, `Volume`, `Pan`, `Tape Stop / Beat Repeat / Glitch`), Full Arranger (จัดเรียง/เพิ่ม/ทำซ้ำ/ลบท่อนเพลง, Drop Silence ก่อนเข้าฮุก, Key Modulation ท่อนฮุกสุดท้าย `+1/+2`, Time Signatures `4/4`, `3/4`, `6/8`, Tempo Ramp/Ritardando), และ Full Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`)
- **4. Pro Mixing & Mastering:** Visual 5-Band Parametric EQ พร้อม Live Spectrum Overlay, Modular Per-Track FX Rack แบบจัดลำดับได้ + Bypass A/B (Compressor + GR Meter, Tape/Tube Saturation, Chorus/Flanger/Phaser, BPM Ping-Pong Delay, Lo-Fi/Bitcrusher), Group Buses + Parallel NY Drum Compression, Mastering Target Presets (`Spotify -14 LUFS`, `Apple -16 LUFS`, `Club -8 LUFS`, `Atmos -18 LUFS`), และ Reference Track A/B Comparison
- **5. Hardware, Live Recording & Release Export:** Web MIDI API + Live Quantized Recording (50–100%), Export `.WAV` (`16/24/32-bit` 2.0/Binaural/5.1/7.1), `.MP3` (320 kbps + ID3v2.3 + ปกเพลง), `.FLAC` (Lossless 16/24-bit + Metadata + ปกเพลง), **1-Click ZIP All Stems**, Cover Art Studio, และ Audio-Reactive Visualizer Video (`.WebM` 16:9 / 1:1 / 9:16)

## การใช้งานในเครื่อง
```powershell
npm.cmd install
npm.cmd test       # รัน unit tests
npm.cmd run dev    # เปิด dev server ที่ http://localhost:8138/
npm.cmd run build  # build ลง dist/
npm.cmd run preview # ทดสอบ dist/ ทั้ง / และ /music-studio-pro-2026/
npm.cmd run deploy # build และ push dist/ ขึ้นสาขา gh-pages
```

## License
MIT — ดูรายละเอียดไลบรารีและ SoundFont ที่ [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
