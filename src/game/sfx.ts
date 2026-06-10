// Tiny WebAudio synth SFX — no assets needed
let ctx: AudioContext | null = null
let muted = false

function ac(): AudioContext | null {
  if (muted) return null
  try {
    if (!ctx) ctx = new AudioContext()
    if (ctx.state === 'suspended') ctx.resume()
    return ctx
  } catch {
    return null
  }
}

export function setMuted(m: boolean) {
  muted = m
}
export function isMuted() {
  return muted
}

function tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.08, slide = 0, delay = 0) {
  const a = ac()
  if (!a) return
  const t0 = a.currentTime + delay
  const o = a.createOscillator()
  const g = a.createGain()
  o.type = type
  o.frequency.setValueAtTime(freq, t0)
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur)
  g.gain.setValueAtTime(vol, t0)
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
  o.connect(g).connect(a.destination)
  o.start(t0)
  o.stop(t0 + dur + 0.02)
}

function noise(dur: number, vol = 0.12, delay = 0, lowpass = 1200) {
  const a = ac()
  if (!a) return
  const t0 = a.currentTime + delay
  const len = Math.floor(a.sampleRate * dur)
  const buf = a.createBuffer(1, len, a.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len)
  const src = a.createBufferSource()
  src.buffer = buf
  const f = a.createBiquadFilter()
  f.type = 'lowpass'
  f.frequency.value = lowpass
  const g = a.createGain()
  g.gain.setValueAtTime(vol, t0)
  src.connect(f).connect(g).connect(a.destination)
  src.start(t0)
}

export const sfx = {
  select: () => tone(660, 0.06, 'square', 0.05),
  cancel: () => tone(330, 0.08, 'square', 0.05, -120),
  moveTick: () => tone(880, 0.03, 'triangle', 0.04),
  attack: () => {
    noise(0.25, 0.18, 0, 900)
    tone(110, 0.22, 'sawtooth', 0.1, -60)
  },
  death: () => {
    noise(0.5, 0.22, 0, 600)
    tone(80, 0.5, 'sawtooth', 0.12, -50)
  },
  counter: () => {
    noise(0.18, 0.1, 0.12, 1000)
  },
  capture: () => {
    tone(523, 0.09, 'square', 0.06)
    tone(659, 0.09, 'square', 0.06, 0, 0.09)
    tone(784, 0.16, 'square', 0.07, 0, 0.18)
  },
  captureTick: () => tone(440, 0.07, 'square', 0.05, 60),
  cash: () => {
    tone(988, 0.06, 'square', 0.05)
    tone(1319, 0.1, 'square', 0.05, 0, 0.06)
  },
  build: () => {
    tone(220, 0.08, 'square', 0.07)
    tone(330, 0.08, 'square', 0.07, 0, 0.08)
    noise(0.1, 0.06, 0.16, 2000)
  },
  turn: () => {
    tone(392, 0.1, 'triangle', 0.08)
    tone(523, 0.1, 'triangle', 0.08, 0, 0.1)
    tone(659, 0.18, 'triangle', 0.09, 0, 0.2)
  },
  error: () => tone(160, 0.15, 'sawtooth', 0.06, -40),
  win: () => {
    ;[523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'square', 0.08, 0, i * 0.13))
  },
}
