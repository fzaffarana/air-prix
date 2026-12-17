// Lógica de una sala online, sin sockets ni Cloudflare: entra gente, todos confirman, cuenta regresiva,
// carrera con bots que completan la grilla y resultados. El servidor (online/worker.js) solo la conecta.
import { clamp } from './motion.js';
import { buildTrack } from './track.js';
import { driveBot, separateCars } from './ai.js';
import { DRIVERS, LEVELS, LIGHT_EVERY, botPace, gridSlot } from './race.js';

export const MAX_PLAYERS = 5;
export const COUNTDOWN_MS = 10_000; // desde que todos confirman hasta que arranca
export const FLY_IN_MS = 2200; // entrada de la cámara al cockpit, antes de la primera luz
export const RESULTS_MS = 10_000; // tabla final antes de volver a la sala
export const RACE_LIMIT_MS = 9 * 60_000; // una carrera nunca queda abierta para siempre
export const SILENT_MS = 12_000; // un piloto que no manda su posición en este tiempo no está corriendo
export const LAPS = 3;
const HUMAN_COLORS = ['#ffcf24', '#37a7e8', '#ff7ab8', '#7ee081', '#ff8a3d'];
const LEVEL = 'even';

let sharedTrack = null;
const theTrack = () => (sharedTrack ??= buildTrack());

/** Nombre visible: sin caracteres de control ni espacios de más, hasta 14 letras. */
export function cleanName(name, fallback) {
  const text = String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
  return text || fallback;
}

/** Tres letras para la torre de posiciones, sin repetir dentro de la carrera. */
function shortNames(names) {
  const used = new Set();
  return names.map((name) => {
    const letters = name.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase().padEnd(3, 'X');
    let short = letters.slice(0, 3);
    for (let i = 2; used.has(short); i++) short = letters.slice(0, 2) + (i % 10);
    used.add(short);
    return short;
  });
}

export class RoomCore {
  constructor({ random = Math.random, laps = LAPS } = {}) {
    this.random = random;
    this.laps = laps;
    this.players = new Map(); // id → { id, name, control, ready, color, waiting }
    this.phase = 'lobby';
    this.startsAt = null;
    this.race = null;
    this.results = null;
    this.resultsUntil = 0;
  }

  /** Datos que un jugador tiene guardados en su socket: alcanzan para rearmar la sala tras hibernar. */
  restore(player) {
    if (this.players.size < MAX_PLAYERS) this.players.set(player.id, { ...player, ready: Boolean(player.ready), waiting: false });
  }

  join(id, { name, control } = {}, now = Date.now()) {
    if (this.players.has(id)) return this.update(id, { name, control }, now);
    if (this.players.size >= MAX_PLAYERS) return { full: true };
    const color = HUMAN_COLORS.find((c) => ![...this.players.values()].some((p) => p.color === c));
    this.players.set(id, {
      id, color, ready: false,
      name: cleanName(name, `Piloto ${this.players.size + 1}`),
      control: control === 'head' ? 'head' : 'keys',
      waiting: this.phase === 'race' || this.phase === 'results', // entra en la próxima
    });
    if (this.phase === 'countdown') this.cancelCountdown(); // alguien nuevo: todos confirman otra vez
    return { ok: true };
  }

  update(id, { name, control, ready } = {}, now = Date.now()) {
    const player = this.players.get(id);
    if (!player) return { ok: false };
    if (name !== undefined) player.name = cleanName(name, player.name);
    if (control !== undefined) player.control = control === 'head' ? 'head' : 'keys';
    if (ready !== undefined && (this.phase === 'lobby' || this.phase === 'countdown') && !player.waiting) {
      player.ready = Boolean(ready);
      if (!player.ready && this.phase === 'countdown') this.cancelCountdown();
    }
    this.checkStart(now);
    return { ok: true };
  }

  leave(id, now = Date.now()) {
    if (!this.players.delete(id)) return;
    if (this.phase === 'countdown') this.cancelCountdown();
    if (this.phase === 'race') {
      const car = this.race.cars.find((c) => c.id === id);
      if (car && car.finishedAt === null) car.left = true;
      this.checkEnd(now);
    }
    if (this.players.size === 0) this.reset();
    else this.checkStart(now);
  }

  reset() {
    this.phase = 'lobby';
    this.startsAt = null;
    this.race = null;
    this.results = null;
    for (const player of this.players.values()) { player.ready = false; player.waiting = false; }
  }

  checkStart(now = Date.now()) {
    if (this.phase !== 'lobby') return;
    const racers = [...this.players.values()].filter((p) => !p.waiting);
    if (racers.length && racers.every((p) => p.ready)) this.beginCountdown(now);
  }

  cancelCountdown() {
    this.phase = 'lobby';
    this.startsAt = null;
    this.race = null;
  }

  /** Arma la grilla al empezar la cuenta: así cada jugador sabe todo de antemano y la largada coincide. */
  beginCountdown(now) {
    const track = theTrack();
    const humans = [...this.players.values()].filter((p) => !p.waiting).sort(() => this.random() - 0.5);
    const botCount = MAX_PLAYERS - humans.length;
    const bots = DRIVERS.slice(0, botCount).map((driver, i) => ({ ...driver, id: `bot${i}`, human: false, pace: botPace(LEVEL, i, botCount, this.random) }));
    // Los bots largan adelante: la gracia es pasarlos.
    const entries = [...bots, ...humans.map((p) => ({ id: p.id, name: p.name, color: p.color, human: true }))];
    const shorts = shortNames(entries.map((car) => (car.human ? car.name : car.short)));
    this.startsAt = now + COUNTDOWN_MS;
    const lightsAt = this.startsAt + FLY_IN_MS;
    const goAt = lightsAt + (LIGHT_EVERY * 5 + 0.5 + this.random() * 1.5) * 1000;
    this.race = {
      startsAt: this.startsAt, lightsAt, goAt, laps: this.laps, lastTick: null,
      cars: entries.map((car, i) => {
        const slot = gridSlot(i + 1);
        return {
          id: car.id, name: car.name, short: shorts[i], color: car.color, human: car.human, slot, grid: slot.d,
          total: slot.s, s: track.length + slot.s, d: slot.d, v: 0, yaw: 0, steer: 0, brake: 0,
          pace: car.pace, bias: (this.random() - 0.5) * 1.6, launch: 0.12 + this.random() * 0.22, dodge: 0,
          finishedAt: null, left: false, seen: 0,
        };
      }),
    };
    this.phase = 'countdown';
  }

  /** Estado que manda cada jugador durante la carrera. Se ignora todo lo que no tenga sentido físico. */
  carState(id, data, now = Date.now()) {
    if (this.phase !== 'race') return;
    const car = this.race.cars.find((c) => c.id === id && c.human);
    if (!car || car.finishedAt !== null) return;
    const track = theTrack();
    const valid = ['total', 'd', 'v', 'yaw', 'steer'].every((key) => Number.isFinite(data[key]));
    if (!valid) return;
    car.total = clamp(data.total, -200, this.laps * track.length + 600);
    car.s = ((car.total % track.length) + track.length) % track.length;
    car.d = clamp(data.d, -40, 40);
    car.v = clamp(data.v, 0, 120);
    car.yaw = clamp(data.yaw, -1.6, 1.6);
    car.steer = clamp(data.steer, -1, 1);
    car.brake = data.brake ? 1 : 0;
    car.seen = now;
  }

  finished(id, time, now = Date.now()) {
    if (this.phase !== 'race') return;
    const car = this.race.cars.find((c) => c.id === id && c.human);
    if (!car || car.finishedAt !== null || !Number.isFinite(time)) return;
    // El tiempo lo mide cada jugador; el servidor solo descarta lo imposible.
    const elapsed = (now - this.race.goAt) / 1000;
    car.finishedAt = clamp(time, Math.min(elapsed, 20), elapsed + 2);
    car.total = Math.max(car.total, this.laps * theTrack().length);
    this.checkEnd(now);
  }

  /** Avanza la sala. Devuelve true si cambió de fase (hay que avisar a todos). */
  tick(now = Date.now()) {
    if (this.phase === 'countdown' && now >= this.startsAt) {
      this.phase = 'race';
      this.race.lastTick = now;
      return true;
    }
    if (this.phase === 'race') {
      this.driveBots(now);
      return this.checkEnd(now);
    }
    if (this.phase === 'results' && now >= this.resultsUntil) {
      this.reset();
      return true;
    }
    return false;
  }

  driveBots(now) {
    const { race } = this;
    const track = theTrack();
    const dt = clamp((now - race.lastTick) / 1000, 0, 0.1);
    race.lastTick = now;
    const elapsed = (now - race.goAt) / 1000;
    if (elapsed <= 0) return;
    const active = race.cars.filter((car) => !car.left);
    // Los bots persiguen al humano que va adelante, para que la carrera quede cerca.
    const leader = Math.max(...active.filter((car) => car.human).map((car) => car.total), -Infinity);
    for (const bot of active) {
      if (bot.human || elapsed < bot.launch) continue;
      driveBot(bot, active.filter((other) => other !== bot), track, {
        dt, reference: Number.isFinite(leader) ? leader : bot.total, catchUp: LEVELS[LEVEL].catchUp, cruise: bot.finishedAt !== null,
      });
      if (bot.finishedAt === null && bot.total >= race.laps * track.length) bot.finishedAt = elapsed;
    }
    separateCars(active, track, {
      fixed: (car) => car.human, // a los humanos los mueve su propia compu
      move: (car, along, across) => {
        car.d = clamp(car.d + across, -track.halfWidth, track.halfWidth);
        car.total += along;
        car.s = ((car.total % track.length) + track.length) % track.length;
      },
    });
  }

  checkEnd(now) {
    if (this.phase !== 'race') return false;
    // Cuenta solo a quien está corriendo de verdad: el que no manda su posición (pantalla trabada,
    // pestaña cerrada) no puede dejar a toda la sala esperando.
    const elapsed = now - this.race.goAt;
    const racing = (car) => car.finishedAt !== null || (car.seen ? now - car.seen < SILENT_MS : elapsed < SILENT_MS);
    const humans = this.race.cars.filter((car) => car.human && !car.left && racing(car));
    const done = humans.every((car) => car.finishedAt !== null);
    if (!humans.length || done || now - this.race.goAt > RACE_LIMIT_MS) {
      this.finishRace(now);
      return true;
    }
    return false;
  }

  finishRace(now) {
    const cars = [...this.race.cars];
    cars.sort((a, b) => {
      if (a.left !== b.left) return a.left ? 1 : -1;
      if (a.finishedAt !== null && b.finishedAt !== null) return a.finishedAt - b.finishedAt;
      if (a.finishedAt !== null) return -1;
      if (b.finishedAt !== null) return 1;
      return b.total - a.total;
    });
    this.results = cars.map((car, i) => ({ id: car.id, name: car.name, short: car.short, color: car.color, human: car.human, position: i + 1, time: car.finishedAt, left: car.left }));
    this.phase = 'results';
    this.resultsUntil = now + RESULTS_MS;
    this.race = null;
    for (const player of this.players.values()) { player.ready = false; player.waiting = false; }
  }

  // ---------- Mensajes ----------

  lobbyMessage() {
    return {
      t: 'room', phase: this.phase, max: MAX_PLAYERS, startsAt: this.startsAt,
      players: [...this.players.values()].map(({ id, name, control, ready, color, waiting }) => ({ id, name, control, ready, color, waiting })),
      race: this.race && this.phase !== 'lobby' ? this.raceInfo() : null,
      results: this.phase === 'results' ? this.results : null,
    };
  }

  raceInfo() {
    const { startsAt, lightsAt, goAt, laps, cars } = this.race;
    return { startsAt, lightsAt, goAt, laps, cars: cars.map(({ id, name, short, color, human, slot }) => ({ id, name, short, color, human, grid: slot })) };
  }

  /** Posición de todos los autos, compacta: [id, distancia, lateral, velocidad, giro, volante, freno, terminó]. */
  tickMessage(now = Date.now()) {
    const round = (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits;
    return {
      t: 'tick', s: now,
      cars: this.race.cars.filter((car) => !car.left).map((car) => [
        car.id, round(car.total, 2), round(car.d, 2), round(car.v, 1), round(car.yaw ?? 0, 3), round(car.steer ?? 0, 2),
        car.human ? car.brake : car.braking ? 1 : 0, car.finishedAt === null ? 0 : 1,
      ]),
    };
  }
}

