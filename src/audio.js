// Sonido sintetizado con Web Audio: motor, viento, gomas, pianos y avisos. No usa archivos.
import { clamp } from './motion.js';

export function createAudio() {
  let ctx = null;
  let master = null;
  let voices = null;
  let muted = false;

  const gainNode = (value, to) => {
    const node = ctx.createGain();
    node.gain.value = value;
    node.connect(to);
    return node;
  };
  const oscillator = (type, detune, to) => {
    const node = ctx.createOscillator();
    node.type = type;
    node.detune.value = detune;
    node.connect(to);
    node.start();
    return node;
  };
  const filterNode = (type, frequency, q, to) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    node.connect(to);
    return node;
  };

  function build() {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.ratio.value = 5;
    compressor.connect(ctx.destination);
    master = gainNode(muted ? 0 : 0.8, compressor);

    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const noise = (to) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(to);
      source.start();
      return source;
    };

    // Motor propio: dos sierras apenas desafinadas más una cuadrada una octava abajo.
    const engineGain = gainNode(0, master);
    const engineTone = filterNode('lowpass', 900, 1.1, engineGain);
    const grit = ctx.createWaveShaper();
    grit.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 2.2));
    grit.connect(engineTone);
    const engine = [
      [oscillator('sawtooth', 0, gainNode(0.5, grit)), 1],
      [oscillator('sawtooth', 9, gainNode(0.36, grit)), 1.5],
      [oscillator('square', -6, gainNode(0.2, grit)), 0.5],
    ];

    // Rival más cercano, ubicado a izquierda o derecha.
    const pan = ctx.createStereoPanner();
    pan.connect(master);
    const rivalGain = gainNode(0, pan);
    const rivalTone = filterNode('lowpass', 1900, 0.8, rivalGain);
    const rival = [[oscillator('sawtooth', 5, gainNode(0.6, rivalTone)), 1], [oscillator('square', -8, gainNode(0.32, rivalTone)), 0.5]];

    const windGain = gainNode(0, master);
    const wind = filterNode('bandpass', 600, 0.6, windGain);
    noise(wind);
    const squealGain = gainNode(0, master);
    const squeal = filterNode('bandpass', 1150, 9, squealGain);
    noise(squeal);
    const dirtGain = gainNode(0, master);
    noise(filterNode('lowpass', 260, 0.7, dirtGain));
    const kerbGain = gainNode(0, master);
    const kerb = oscillator('square', 0, filterNode('lowpass', 150, 0.8, kerbGain));
    voices = { engineGain, engineTone, engine, pan, rivalGain, rivalTone, rival, windGain, wind, squealGain, squeal, dirtGain, kerbGain, kerb, noise };
  }

  const glide = (param, value, time = 0.04) => param.setTargetAtTime(value, ctx.currentTime, time);

  function tone(frequency, duration = 0.12, volume = 0.12, type = 'sine', delay = 0) {
    if (!ctx) return;
    const at = ctx.currentTime + delay;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    gain.connect(master);
    const source = ctx.createOscillator();
    source.type = type;
    source.frequency.value = frequency;
    source.connect(gain);
    source.start(at);
    source.stop(at + duration + 0.02);
  }

  return {
    /** El navegador solo permite sonido después de un clic o una tecla. */
    unlock() {
      try {
        if (!ctx) { ctx = new AudioContext(); build(); }
        ctx.resume().catch(() => {});
      } catch { ctx = null; /* el juego funciona igual sin sonido */ }
    },
    get muted() { return muted; },
    setMuted(value) {
      muted = value;
      if (ctx) glide(master.gain, muted ? 0 : 0.8, 0.03);
    },

    /** `near`: { distance, side, v, rpm } del rival más cercano, o null. */
    update(car, { on, near }) {
      if (!ctx) return;
      const v = voices;
      const level = on ? 1 : 0;
      const base = 96 + car.rpm * 480; // un V6 a 12.000 vueltas ronda los 600 Hz
      for (const [node, ratio] of v.engine) glide(node.frequency, base * ratio, 0.025);
      glide(v.engineTone.frequency, 620 + car.throttle * 2100 + car.rpm * 1900, 0.05);
      glide(v.engineGain.gain, level * (0.05 + car.throttle * 0.075 + car.rpm * 0.02), 0.05);

      const speed = clamp(car.v / 90, 0, 1);
      glide(v.wind.frequency, 350 + speed * 900, 0.1);
      glide(v.windGain.gain, level * speed ** 2 * 0.11, 0.1);
      const slip = clamp((car.grip - 0.82) / 0.18, 0, 1) * clamp(car.v / 18, 0, 1) * (1 - car.offtrack);
      glide(v.squealGain.gain, level * slip * 0.16, 0.06);
      glide(v.squeal.frequency, 1050 + slip * 260, 0.08);
      glide(v.dirtGain.gain, level * car.offtrack * clamp(car.v / 20, 0, 1) * 0.5, 0.05);
      glide(v.kerb.frequency, clamp(car.v / 2.2, 12, 46), 0.03);
      glide(v.kerbGain.gain, level * (car.kerb ? clamp(car.v / 15, 0, 1) * 0.16 : 0), 0.03);

      const close = near ? clamp(1 - near.distance / 45, 0, 1) ** 1.6 : 0;
      glide(v.rivalGain.gain, level * close * 0.07, 0.08);
      if (near) {
        const pitch = (92 + near.rpm * 460) * (1 + clamp((car.v - near.v) / 340, -0.12, 0.12) * Math.sign(near.ahead));
        for (const [node, ratio] of v.rival) glide(node.frequency, pitch * ratio, 0.05);
        glide(v.pan.pan, clamp(near.side / 5, -0.85, 0.85), 0.08);
      }
    },

    light() { tone(392, 0.22, 0.16, 'triangle'); },
    go() { tone(784, 0.55, 0.2, 'triangle'); tone(1176, 0.5, 0.07, 'sine'); },
    shift() { tone(150, 0.06, 0.12, 'square'); },
    lap(best) { tone(660, 0.14, 0.13, 'triangle'); tone(best ? 990 : 660, 0.24, 0.13, 'triangle', 0.13); },
    gain() { tone(587, 0.1, 0.1, 'triangle'); tone(880, 0.16, 0.1, 'triangle', 0.08); },
    loss() { tone(440, 0.1, 0.08, 'triangle'); tone(330, 0.18, 0.08, 'triangle', 0.08); },
    ready() { tone(520, 0.14, 0.12); },
    tick() { tone(440, 0.09, 0.12, 'triangle'); },
    finish(podium) {
      (podium ? [523, 659, 784, 1047] : [523, 587, 659]).forEach((f, i) => tone(f, 0.34, 0.14, 'triangle', i * 0.14));
    },
    hit(strength) {
      if (!ctx) return;
      const at = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.16 + strength * 0.42, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.16 + strength * 0.22);
      gain.connect(master);
      const filter = filterNode('lowpass', 320 + strength * 900, 0.8, gain);
      const source = voices.noise(filter);
      source.stop(at + 0.5);
      tone(62, 0.2, 0.1 + strength * 0.25, 'sine');
    },
  };
}
