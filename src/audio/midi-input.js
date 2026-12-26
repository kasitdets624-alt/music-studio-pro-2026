// Web MIDI API Hardware Input Controller + Live Quantized Recording (50-100%) + Metronome/Count-In

const GM_DRUM_MAP = {
  35: "kick", 36: "kick",
  37: "rim", 38: "snare", 40: "snare",
  39: "clap",
  42: "chat", 44: "chat",
  46: "ohat",
  49: "crash", 57: "crash",
  51: "ride", 59: "ride",
  48: "tomH", 50: "tomH", 45: "tomM", 47: "tomM", 41: "tomL", 43: "tomL",
  70: "shaker", 82: "shaker",
};

/**
 * Quantize a recorded timestamp toward nearest musical grid subdivision by strength (0.0 .. 1.0)
 * @param {number} timeSec
 * @param {number} secPerBeat
 * @param {number} gridDiv 2 = 1/8, 4 = 1/16, 6 = 1/16T
 * @param {number} strength 0.5 .. 1.0
 */
export function quantizeTime(timeSec, secPerBeat, gridDiv = 4, strength = 0.85) {
  const step = secPerBeat / Math.max(1, gridDiv);
  const nearest = Math.round(timeSec / step) * step;
  const s = Math.max(0, Math.min(1, strength));
  return Math.max(0, +(timeSec + (nearest - timeSec) * s).toFixed(4));
}

/** Synthesize crisp studio metronome woodblock click */
export function scheduleMetronomeClick(ctx, dest, when, isAccent = false) {
  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(isAccent ? 1560 : 1040, when);
  osc.frequency.exponentialRampToValueAtTime(isAccent ? 980 : 680, when + 0.024);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.linearRampToValueAtTime(isAccent ? 0.42 : 0.24, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.042);

  osc.connect(g);
  g.connect(dest);
  osc.start(when);
  osc.stop(when + 0.05);
}

export class MidiInputController {
  constructor({ onNoteOn, onNoteOff, onDrumHit, onControlChange, onStateChange } = {}) {
    this.access = null;
    this.selectedInputId = "all";
    this.devices = [];
    this.supported = typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
    this.connected = false;
    this.onNoteOn = onNoteOn || (() => {});
    this.onNoteOff = onNoteOff || (() => {});
    this.onDrumHit = onDrumHit || (() => {});
    this.onControlChange = onControlChange || (() => {});
    this.onStateChange = onStateChange || (() => {});
    this._boundMsg = this._handleMessage.bind(this);
  }

  async init() {
    if (!this.supported) {
      this.onStateChange({ supported: false, connected: false, devices: [] });
      return false;
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.access.onstatechange = () => this._refreshDevices();
      this._refreshDevices();
      return true;
    } catch {
      this.onStateChange({ supported: true, connected: false, devices: [], denied: true });
      return false;
    }
  }

  selectInput(id) {
    this.selectedInputId = id || "all";
    this._bindInputs();
  }

  _refreshDevices() {
    if (!this.access) return;
    this.devices = [];
    for (const inp of this.access.inputs.values()) {
      this.devices.push({ id: inp.id, name: inp.name || "MIDI Device", manufacturer: inp.manufacturer || "" });
    }
    this.connected = this.devices.length > 0;
    this._bindInputs();
    this.onStateChange({ supported: true, connected: this.connected, devices: this.devices });
  }

  _bindInputs() {
    if (!this.access) return;
    for (const inp of this.access.inputs.values()) {
      inp.onmidimessage = this.selectedInputId === "all" || this.selectedInputId === inp.id ? this._boundMsg : null;
    }
  }

  _handleMessage(ev) {
    const data = ev.data;
    if (!data || data.length < 2) return;
    const status = data[0] & 0xf0;
    const ch = data[0] & 0x0f;
    const d1 = data[1];
    const d2 = data[2] ?? 0;

    if (status === 0x90 && d2 > 0) {
      const vel = Math.max(0.15, Math.min(1, d2 / 127));
      if (ch === 9 || (d1 >= 35 && d1 <= 51 && ch === 9)) {
        const drumType = GM_DRUM_MAP[d1] || "kick";
        this.onDrumHit({ type: drumType, midi: d1, vel });
      } else {
        this.onNoteOn({ midi: d1, vel, channel: ch });
      }
    } else if (status === 0x80 || (status === 0x90 && d2 === 0)) {
      this.onNoteOff({ midi: d1, channel: ch });
    } else if (status === 0xb0) {
      this.onControlChange({ cc: d1, value: d2 / 127, channel: ch });
    }
  }
}
