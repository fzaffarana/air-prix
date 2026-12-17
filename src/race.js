// Reglas de la carrera: semáforo, rivales, posiciones, vueltas y llegada. Sin DOM ni three.js.
import { clamp } from './motion.js';
import { HALF_WIDTH, gapBetween } from './track.js';
import { autopilot, createCar, revInPlace, stepCar } from './car.js';
import { driveBot, separateCars } from './ai.js';

export const DRIVERS = [
  { name: 'Vega', short: 'VEG', color: '#e8443a' },
  { name: 'Ibarra', short: 'IBA', color: '#1f9e8f' },
  { name: 'Monti', short: 'MON', color: '#2f6fe0' },
  { name: 'Quiroga', short: 'QUI', color: '#f08a24' },
  { name: 'Bianco', short: 'BIA', color: '#f4f2ee' },
  { name: 'Salas', short: 'SAL', color: '#e3609b' },
  { name: 'Duarte', short: 'DUA', color: '#3b3f4d', chip: '#37d68b' }, // auto oscuro: en los carteles va su verde
];

// Ritmo del más rápido y del más lento respecto de la referencia del circuito.
export const LEVELS = {
  calm: { best: 0.78, worst: 0.64, catchUp: 0.05 },
  even: { best: 0.85, worst: 0.72, catchUp: 0.05 },
  fierce: { best: 0.94, worst: 0.83, catchUp: 0.03 },
};

const GRID_GAP = 9;
export const LIGHT_EVERY = 0.85;
export const gridSlot = (position) => ({ s: -8 - (position - 1) * GRID_GAP, d: position % 2 ? -3.1 : 3.1 });

/** Ritmo de un bot según el nivel: el primero de la grilla es el más rápido. */
export function botPace(level, index, count, random) {
  const { best, worst } = LEVELS[level];
  return best + ((worst - best) * index) / Math.max(1, count - 1) + (random() - 0.5) * 0.012;
}

export class Race {
  constructor(track, random = Math.random) {
    this.track = track;
    this.random = random;
    this.options = { laps: 3, level: 'even', assist: true };
    this.reset();
  }

  reset() {
    const count = DRIVERS.length;
    this.phase = 'idle';
    this.laps = this.options.laps;
    this.time = 0; // cronómetro del jugador: se detiene al cruzar la meta
    this.clock = 0; // reloj de la sesión: sigue corriendo para ordenar al resto
    this.lights = 0;
    this.draft = 0;
    this.shake = 0;
    this.events = [];
    this.lapTimes = [];
    this.lapStart = 0;
    this.splits = new Float64Array(this.track.count); // tiempo de paso por cada punto de la vuelta
    this.bestSplits = null;
    this.splitAt = 0;
    this.reaction = null;
    this.result = null;
    this.hitCooldown = 0;
    const slot = gridSlot(count + 1); // el jugador larga último: la carrera es remontar
    this.player = createCar(this.track, slot.s, slot.d);
    this.player.isPlayer = true;
    this.rivals = DRIVERS.map((driver, i) => {
      const from = gridSlot(i + 1);
      return {
        ...driver, id: i, total: from.s, s: this.track.length + from.s, d: from.d, lane: from.d, grid: from.d, v: 0, gear: 1, braking: false,
        pace: botPace(this.options.level, i, count, this.random),
        bias: (this.random() - 0.5) * 1.6, launch: 0.12 + this.random() * 0.22, dodge: 0, finishedAt: null,
      };
    });
    this.position = count + 1;
    this.online = null;
  }

  /**
   * Carrera online: los rivales los mueve la sala (bots) o sus dueños (personas); acá solo se simula
   * el auto propio. Los horarios vienen del servidor, ya pasados al reloj local.
   */
  startOnline({ cars, laps, me, lightsAt, goAt }) {
    this.options.laps = laps;
    this.reset();
    const mine = cars.find((car) => car.id === me);
    this.player = createCar(this.track, mine.grid.s, mine.grid.d);
    this.player.isPlayer = true;
    this.rivals = cars.filter((car) => car.id !== me).map((car) => ({
      id: car.id, name: car.name, short: car.short, color: car.color, human: car.human, remote: true,
      total: car.grid.s, s: this.track.length + car.grid.s, d: car.grid.d, grid: car.grid.d,
      v: 0, yaw: 0, steer: 0, braking: false, finishedAt: null, gone: false,
    }));
    this.position = cars.indexOf(mine) + 1;
    this.online = { lightsAt, goAt };
    this.phase = 'grid';
    this.hold = (goAt - lightsAt) / 1000;
    this.clock = -Infinity;
  }

  /** En online el reloj no se acumula cuadro a cuadro: sale del horario compartido, igual para todos. */
  syncClock(now) {
    if (!this.online) return;
    if (this.phase === 'grid') this.clock = (now - this.online.lightsAt) / 1000;
    else if (this.phase === 'racing' || this.phase === 'finished') this.clock = (now - this.online.goAt) / 1000;
  }

  /** Posición de los autos ajenos (ya interpolada). Los que no aparecen se fueron de la carrera. */
  applyRemotes(remotes) {
    for (const rival of this.rivals) {
      const car = remotes.get(rival.id);
      if (!car) { rival.gone = rival.gone || this.phase === 'racing'; continue; }
      if (rival.lost) continue; // se cortó la conexión: queda oculto
      Object.assign(rival, { total: car.total, d: car.d, v: car.v, yaw: car.yaw, steer: car.steer, braking: car.brake, gone: false });
      rival.s = ((rival.total % this.track.length) + this.track.length) % this.track.length;
      if (car.finished && rival.finishedAt === null) rival.finishedAt = this.clock;
    }
  }

  /** Arranca la secuencia de largada. `delay` deja lugar a la entrada de cámara al cockpit. */
  start(delay = 0) {
    this.reset();
    this.phase = 'grid';
    this.clock = -delay;
    this.hold = LIGHT_EVERY * 5 + 0.5 + this.random() * 1.5;
  }

  pause() {
    if (this.online) return false; // los demás siguen corriendo
    if (this.phase !== 'grid' && this.phase !== 'racing' && this.phase !== 'resuming') return false;
    if (this.phase !== 'resuming') this.resumeTo = this.phase;
    this.phase = 'paused';
    return true;
  }

  /** Vuelve con cuenta regresiva, para acomodar la cabeza y los dedos antes de seguir. */
  resume(countdown = 3) {
    if (this.phase !== 'paused') return false;
    this.phase = 'resuming';
    this.resumeIn = countdown;
    return true;
  }

  get active() {
    return this.phase === 'grid' || this.phase === 'racing' || this.phase === 'resuming';
  }

  get lap() {
    return clamp(Math.floor(this.player.total / this.track.length) + 1, 1, this.laps);
  }

  get lapTime() {
    return this.time - this.lapStart;
  }

  /** Segundos de diferencia con la mejor vuelta en este mismo punto; null hasta tener referencia. */
  get delta() {
    return this.bestSplits ? this.lapTime - this.bestSplits[this.player.index] : null;
  }

  get bestLap() {
    return this.lapTimes.length ? Math.min(...this.lapTimes) : null;
  }

  update(dt, input) {
    dt = clamp(dt, 0, 0.05);
    if (this.phase === 'resuming') {
      this.resumeIn -= dt;
      if (input.hold) this.resumeIn = Math.max(this.resumeIn, 0.9);
      if (this.resumeIn <= 0) this.phase = this.resumeTo;
      return;
    }
    if (this.phase === 'idle') revInPlace(this.player, input, dt); // permite probar el volante antes de largar
    else if (this.phase === 'grid') this.updateGrid(dt, input);
    else if (this.phase === 'racing' || this.phase === 'finished') this.updateRace(dt, input);
  }

  updateGrid(dt, input) {
    if (!this.online) this.clock += dt;
    if (input.hold && !this.online) this.clock = Math.min(this.clock, 0); // el semáforo espera a que el volante esté centrado
    revInPlace(this.player, input, dt);
    const lights = clamp(Math.floor(this.clock / LIGHT_EVERY), 0, 5);
    if (lights > this.lights) {
      this.lights = lights;
      this.events.push({ type: 'light', lights });
    }
    if (this.clock >= this.hold) {
      this.lights = 0;
      if (!this.online) this.clock = 0;
      this.phase = 'racing';
      this.heldThrottle = input.throttle;
      this.events.push({ type: 'go' });
    }
  }

  updateRace(dt, input) {
    const { player, track } = this;
    const finished = this.phase === 'finished';
    if (!this.online) this.clock += dt;
    if (!finished) this.time = this.clock;
    this.hitCooldown = Math.max(0, this.hitCooldown - dt);
    this.shake = Math.max(0, this.shake - dt * 2.4);
    if (!finished && this.reaction === null && input.throttle && !this.heldThrottle) this.reaction = this.time;
    if (!input.throttle) this.heldThrottle = false;

    this.draft += (this.findDraft() - this.draft) * (1 - Math.exp(-dt * 4));
    const controls = finished ? autopilot(player, track, 0.62) : input;
    const wall = player.wall;
    // Pasos cortos: la física da lo mismo a 60 que a 120 cuadros por segundo.
    const steps = Math.max(1, Math.ceil(dt * 120 - 0.01));
    for (let i = 0; i < steps; i++) stepCar(player, controls, track, dt / steps, { assist: this.options.assist || finished, draft: this.draft });
    if (player.wall > wall + 0.1) this.bump('wall', player.wall);

    if (!this.online) for (const rival of this.rivals) this.driveRival(rival, dt);
    this.separate();
    this.countLaps();
    this.rank();
  }

  findDraft() {
    let best = 0;
    for (const rival of this.rivals) {
      if (rival.gone) continue;
      const gap = gapBetween(this.track, this.player.s, rival.s);
      if (gap < 6 || gap > 42 || this.player.v < 40) continue;
      const aligned = 1 - clamp((Math.abs(rival.d - this.player.d) - 0.6) / 1.6, 0, 1);
      best = Math.max(best, aligned * (1 - (gap - 6) / 42));
    }
    return best;
  }

  driveRival(rival, dt) {
    if (this.time < rival.launch && this.phase === 'racing') return;
    const others = [this.player, ...this.rivals].filter((car) => car !== rival);
    driveBot(rival, others, this.track, {
      dt, reference: this.player.total, catchUp: LEVELS[this.options.level].catchUp,
      cruise: this.phase === 'finished' && rival.finishedAt !== null,
    });
    if (rival.finishedAt === null && rival.total >= this.laps * this.track.length) rival.finishedAt = this.clock;
  }

  /** Choques en coordenadas de pista: separa los autos por el lado que menos se superpone. */
  separate() {
    const { player } = this;
    separateCars([player, ...this.rivals.filter((rival) => !rival.gone)], this.track, {
      fixed: (car) => Boolean(car.remote), // a los autos ajenos los mueve su dueño
      move: (car, along, across) => { if (across) this.slideCar(car, across); if (along) this.advance(car, along); },
      touch: (a, b, kind, strength) => {
        if (a !== player && b !== player) return;
        if (kind === 'side') { player.v *= 0.985; this.bump('touch', strength, 'side'); }
        else this.bump('touch', strength, a === player ? 'front' : 'back');
      },
    });
  }

  slideCar(car, amount) {
    if (car.isPlayer) {
      car.x += this.track.nx[car.index] * amount;
      car.z += this.track.nz[car.index] * amount;
    }
    car.d = car.isPlayer ? car.d + amount : clamp(car.d + amount, -HALF_WIDTH, HALF_WIDTH);
  }

  advance(car, amount) {
    car.total += amount;
    car.s = (((car.s + amount) % this.track.length) + this.track.length) % this.track.length;
    if (car.isPlayer) {
      const heading = this.track.heading[car.index];
      car.x -= Math.sin(heading) * amount;
      car.z -= Math.cos(heading) * amount;
    }
  }

  bump(type, strength, from = 'side') {
    this.shake = Math.max(this.shake, strength);
    if (this.hitCooldown > 0) return;
    this.hitCooldown = 0.45;
    this.events.push({ type, strength, from });
  }

  countLaps() {
    if (this.phase !== 'racing') return;
    const done = Math.floor(this.player.total / this.track.length);
    if (done <= this.lapTimes.length) {
      if (this.player.total < 0) return;
      for (; this.splitAt <= this.player.index; this.splitAt++) this.splits[this.splitAt] = this.lapTime;
      return;
    }
    const time = this.lapTime;
    const best = this.bestLap === null || time < this.bestLap;
    this.splits.fill(time, this.splitAt);
    if (best) this.bestSplits = this.splits;
    this.splits = new Float64Array(this.track.count);
    this.splitAt = 0;
    this.lapTimes.push(time);
    this.lapStart = this.time;
    if (done >= this.laps) this.finish();
    else this.events.push({ type: 'lap', time, best, last: done === this.laps - 1 });
  }

  rank() {
    if (this.phase === 'finished') return;
    const ahead = this.rivals.filter((r) => !r.gone && (r.finishedAt !== null || r.total > this.player.total)).length;
    if (ahead + 1 !== this.position) {
      const gained = ahead + 1 < this.position;
      this.position = ahead + 1;
      if (this.time > 3) this.events.push({ type: gained ? 'gain' : 'loss', position: this.position });
    }
  }

  finish() {
    this.rank();
    this.phase = 'finished';
    this.result = { position: this.position, time: this.time, best: this.bestLap, laps: [...this.lapTimes] };
    this.events.push({ type: 'finish', position: this.position });
  }

  /** Torre de posiciones, de primero a último, con la distancia en segundos al jugador. */
  standings() {
    const cars = [{ ...this.player, short: 'VOS', color: '#ffcf24', you: true, finishedAt: this.result?.time ?? null }, ...this.rivals.filter((r) => !r.gone)];
    return cars
      .sort((a, b) => {
        if (a.finishedAt !== null && b.finishedAt !== null) return a.finishedAt - b.finishedAt;
        if (a.finishedAt !== null) return -1;
        if (b.finishedAt !== null) return 1;
        return b.total - a.total;
      })
      .map((car, i) => ({
        position: i + 1, short: car.short, color: car.chip ?? car.color, you: Boolean(car.you), human: Boolean(car.human),
        gap: car.you ? 0 : (car.total - this.player.total) / Math.max(this.player.v, 25),
      }));
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
