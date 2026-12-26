# Music Studio Pro 2026

เว็บสตูดิโอทำเพลง (Multitrack Web DAW) ความละเอียดสูง **48 kHz / 24-bit** พร้อมระบบเสียง **3D Binaural (Atmos Headphones) / 5.1 / 7.1 Surround** และเครื่องดนตรีจริง 3 สเต็มจาก `MuseScore_General.sf3`

- **Live Site (GitHub Pages):** https://kasitdets624-alt.github.io/music-studio-pro-2026/
- **Repository:** https://github.com/kasitdets624-alt/music-studio-pro-2026

## ฟีเจอร์หลัก
- **8 แนวเพลงร่วมสมัย 2026:** Modern R&B, Modern T-Pop, Afrobeats Pop, UK Garage / 2-Step, Future Synthpop, Dark Melodic Trap, Spatial Lo-Fi, Cinematic Atmos
- **โครงสร้าง 48 ห้อง 8 ท่อน:** `Intro → Verse 1 → Pre-Chorus → Chorus 1 → Verse 2 → Bridge → Final Chorus → Outro` พร้อมวลีทำนอง 4 ห้องแบบ Call-and-Response (`A - A' - B - C`)
- **Hybrid 48 kHz Audio Engine:** 3 สเต็มจริง (`Keys`, `Guitar`, `Strings/Choir` เรนเดอร์ผ่าน Web Worker + Browser Cache Storage) ผสาน Modern DSP (TR-808 6-Partial Hi-Hats, Dual-Detuned Analog Reese & Sub-808, Juno/Supersaw Pads, 3-Formant Vocal Lead พร้อม Natural Vibrato)
- **Zero-Glitch Live Mixing:** ปรับ Gain / Mute / Solo / 3-Band EQ / Reverb Send / ตำแหน่ง 3D X-Y-Z / Width สดได้ระหว่างเล่นโดยไม่สะดุด
- **DAW UX/UI (Studio Obsidian Dark):**
  - Multitrack Timeline พร้อม Section Ruler (คลิกข้าม / ดับเบิลคลิกลูปท่อน), Chord Strip และคลื่นเสียงจริง SF3
  - Mixer Console แนวตั้ง + Dual L/R Master VU + Live FFT Spectrum
  - 3D Atmos Spatial Stage แบบลากวางลูกบอลเสียงสด (Drag-and-Drop HRTF Radar) + Phase Correlation
  - 16-Step Drum Pattern & Piano Roll Editor + สุ่มลายใหม่รายแทร็ก
  - Live Drum Pads (`Q–F`), Smart Diatonic Chords (`1–8`), และ Live Synth Keys (`Z–M`)
- **High-Res Export Studio:** ส่งออก `WAVE_FORMAT_EXTENSIBLE` 48 kHz (`16/24/32-bit`) แบบ `2.0 M/S`, `3D Binaural`, `5.1 (6ch)`, `7.1 (8ch)`, แทร็กเดี่ยว (Solo Stem WAV), `.MID`, และ `.JSON`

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
