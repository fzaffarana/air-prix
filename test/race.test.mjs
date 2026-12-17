import test from 'node:test';
import assert from 'node:assert/strict';
import { HALF_WIDTH, buildTrack, frameAt, gapBetween, project } from '../src/track.js';
import { CAR_LENGTH, CAR_WIDTH, autopilot, createCar, steeringCurvature, stepCar } from '../src/car.js';
import { LEVELS, Race } from '../src/race.js';

const track = buildTrack();
const GAS = { steer: 0, throttle: true, brake: false };
const IDLE = { steer: 0, throttle: false, brake: false };
const FRAME = 1 / 60;

function racing(options = {}, random = () => 0.5) {
  const race = new Race(track, random);
  Object.assign(race.options, options);
  race.start();
  while (race.phase === 'grid') race.update(FRAME, IDLE);
  race.drainEvents();
  return race;
}

test('el circuito cierra, no tiene huecos y los muros quedan afuera de la pista', () => {
  assert.ok(track.length > 2500 && track.length < 3000);
  for (let i = 0; i < track.count; i++) {
    const next = (i + 1) % track.count;
    const gap = Math.hypot(track.x[next] - track.x[i], track.z[next] - track.z[i]);
    assert.ok(Math.abs(gap - track.spacing) < 0.1, `salto en ${i}`);
    assert.ok(track.wallL[i] > HALF_WIDTH + 3 && track.wallR[i] > HALF_WIDTH + 3);
    assert.ok(Math.abs(track.line[i]) < HALF_WIDTH - 1, 'la trazada no pisa el borde');
    assert.ok(track.pace[i] > 15 && track.brakeLimit[i] > 15);
  }
  const turned = track.curvature.reduce((sum, k) => sum + k * track.spacing, 0);
  assert.ok(Math.abs(turned - Math.PI * 2) < 0.05, 'una vuelta completa hacia la derecha');
});

test('proyectar un punto recupera su distancia y su desvío', () => {
  for (const s of [5, 431.7, 1204.3, track.length - 3]) {
    const at = frameAt(track, s);
    const found = project(track, at.x + at.nx * 4, at.z + at.nz * 4, at.index);
    assert.ok(Math.abs(found.d - 4) < 0.15);
    assert.ok(Math.abs(gapBetween(track, s, found.s)) < 0.6);
  }
  assert.ok(Math.abs(gapBetween(track, track.length - 5, 5) - 10) < 1e-9, 'la distancia cruza la línea de largada');
});

test('el auto llega a más de 300, frena fuerte y en el pasto pierde velocidad', () => {
  const straight = buildTrack([{ x: 0, z: -3000, radius: 300 }, { x: 900, z: -3000, radius: 300 }, { x: 900, z: 900, radius: 300 }, { x: 0, z: 900, radius: 300 }]);
  const car = createCar(straight, 0, 0);
  for (let t = 0; t < 22; t += 1 / 120) stepCar(car, GAS, straight, 1 / 120);
  assert.ok(car.v * 3.6 > 300 && car.v * 3.6 < 340, `${car.v * 3.6} km/h`);
  const before = car.total;
  for (let t = 0; t < 8 && car.v > 25; t += 1 / 120) stepCar(car, { steer: 0, throttle: false, brake: true }, straight, 1 / 120);
  assert.ok(car.total - before < 170, 'de 320 a 90 km/h en menos de 170 m');
  const grass = createCar(straight, 600, HALF_WIDTH + 3.4);
  grass.v = 60;
  for (let t = 0; t < 8; t += 1 / 120) stepCar(grass, GAS, straight, 1 / 120);
  assert.equal(grass.offtrack, 1);
  assert.ok(grass.v * 3.6 > 70 && grass.v * 3.6 < 125, `a fondo sobre el pasto: ${grass.v * 3.6} km/h`);
});

test('el volante nunca pide más de lo que el auto puede doblar a esa velocidad', () => {
  assert.equal(Math.abs(steeringCurvature(0, 50)), 0);
  assert.ok(steeringCurvature(1, 12) > steeringCurvature(1, 40) && steeringCurvature(1, 40) > steeringCurvature(1, 85));
  assert.equal(steeringCurvature(-0.5, 40), -steeringCurvature(0.5, 40));
  const car = createCar(track, 100, 0);
  car.v = 50;
  for (let i = 0; i < 20; i++) stepCar(car, { steer: 1, throttle: false, brake: false }, track, 1 / 120);
  assert.ok(car.heading < track.heading[car.index], 'a la derecha, el rumbo baja');
  assert.ok(car.d > 0);
});

test('acelerar sin doblar roza los muros pero el auto nunca queda trabado ni fuera del circuito', () => {
  const race = racing();
  let stuck = 0;
  for (let t = 0; t < 90; t += FRAME) {
    race.update(FRAME, GAS);
    const { player } = race;
    if (race.time > 4 && player.v < 3) stuck += 1;
    assert.ok(player.d <= track.wallR[player.index] && player.d >= -track.wallL[player.index]);
  }
  assert.equal(stuck, 0);
  assert.ok(race.player.total > 1000);
});

test('con el semáforo en rojo el auto no se mueve y las luces se prenden de a una', () => {
  const race = new Race(track, () => 0.5);
  race.start(1);
  const { x, z } = race.player;
  const seen = [];
  while (race.phase === 'grid') {
    race.update(FRAME, GAS);
    for (const event of race.drainEvents()) seen.push(event.type === 'light' ? event.lights : event.type);
  }
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 'go']);
  assert.deepEqual([race.player.x, race.player.z], [x, z]);
  assert.equal(race.position, 8);
  for (let i = 0; i < 60; i++) race.update(FRAME, GAS);
  assert.equal(race.reaction, null, 'quien ya venía acelerando no tiene tiempo de reacción');
});

test('el semáforo y la vuelta de la pausa esperan a que el volante esté centrado', () => {
  const race = new Race(track, () => 0.5);
  race.start(1);
  for (let i = 0; i < 60 * 8; i++) race.update(FRAME, { ...IDLE, hold: true });
  assert.equal(race.phase, 'grid');
  assert.equal(race.lights, 0);
  for (let i = 0; i < 60; i++) race.update(FRAME, IDLE);
  assert.equal(race.lights, 1, 'apenas se centra, arranca la secuencia');
  while (race.phase === 'grid') race.update(FRAME, IDLE);
  race.pause();
  race.resume(3);
  for (let i = 0; i < 60 * 6; i++) race.update(FRAME, { ...IDLE, hold: true });
  assert.equal(race.phase, 'resuming');
  for (let i = 0; i < 60; i++) race.update(FRAME, IDLE);
  assert.equal(race.phase, 'racing');
});

test('la reacción se mide desde que se apagan las luces', () => {
  const race = racing();
  for (let i = 0; i < 15; i++) race.update(FRAME, IDLE);
  race.update(FRAME, GAS);
  assert.ok(Math.abs(race.reaction - 16 * FRAME) < 1e-9);
});

test('una carrera manejada por la trazada cuenta vueltas, guarda la mejor y termina', () => {
  const race = racing({ laps: 2, level: 'calm' });
  const events = [];
  let walls = 0;
  for (let t = 0; t < 200 && race.phase === 'racing'; t += FRAME) {
    race.update(FRAME, autopilot(race.player, track, 0.9));
    for (const event of race.drainEvents()) { events.push(event); if (event.type === 'wall') walls += 1; }
  }
  assert.equal(race.phase, 'finished');
  assert.equal(walls, 0);
  assert.equal(race.lapTimes.length, 2);
  assert.ok(race.lapTimes.every((time) => time > 45 && time < 80), race.lapTimes.join());
  assert.ok(Math.abs(race.lapTimes[0] + race.lapTimes[1] - race.result.time) < 1e-6);
  assert.equal(race.result.best, Math.min(...race.lapTimes));
  assert.equal(events.filter((e) => e.type === 'lap').length, 1);
  assert.equal(events.find((e) => e.type === 'lap').last, true);
  assert.ok(race.position < 8, 'a buen ritmo se pasa a alguien');
  const { time } = race.result;
  for (let i = 0; i < 120; i++) race.update(FRAME, IDLE);
  assert.equal(race.result.time, time, 'el cronómetro queda detenido en la meta');
  assert.ok(race.player.v > 5, 'el auto sigue en la vuelta de honor');
  assert.equal(race.standings().filter((car) => car.you)[0].position, race.position);
});

test('la diferencia con la mejor vuelta existe desde la segunda vuelta', () => {
  const race = racing({ laps: 3, level: 'calm' });
  let before = null;
  while (race.lapTimes.length < 1) { race.update(FRAME, autopilot(race.player, track, 0.85)); before = race.delta; if (race.lapTimes.length < 1) assert.equal(before, null); }
  for (let t = 0; t < 20; t += FRAME) race.update(FRAME, autopilot(race.player, track, 0.85));
  assert.ok(race.delta < -1, 'lanzado es más rápido que con largada detenida');
});

test('la pausa congela todo y la vuelta es con cuenta regresiva', () => {
  const race = racing();
  for (let i = 0; i < 120; i++) race.update(FRAME, GAS);
  assert.equal(race.pause(), true);
  assert.equal(race.pause(), false);
  const frozen = JSON.stringify([race.time, race.player, race.rivals.map((r) => r.total)]);
  for (let i = 0; i < 60; i++) race.update(FRAME, GAS);
  assert.equal(JSON.stringify([race.time, race.player, race.rivals.map((r) => r.total)]), frozen);
  race.resume(1);
  race.update(FRAME, GAS);
  assert.equal(race.phase, 'resuming');
  for (let i = 0; i < 30; i++) race.update(FRAME, GAS);
  race.pause();
  race.resume(0.1);
  for (let i = 0; i < 8; i++) race.update(FRAME, GAS);
  assert.equal(race.phase, 'racing', 'pausar durante la cuenta regresiva no pierde la carrera');
});

test('los choques separan los autos: ni se atraviesan ni se encastran', () => {
  const race = racing();
  const { player } = race;
  const [rival] = race.rivals;
  for (let i = 0; i < 240; i++) race.update(FRAME, GAS);
  Object.assign(rival, { total: player.total + 4, s: (player.s + 4) % track.length, d: player.d, v: player.v - 20 });
  const speed = player.v;
  race.drainEvents();
  race.update(FRAME, GAS);
  const along = Math.abs(gapBetween(track, player.s, rival.s));
  const across = Math.abs(player.d - rival.d);
  assert.ok(along >= CAR_LENGTH - 0.6 || across >= CAR_WIDTH - 0.1);
  assert.ok(player.v < speed, 'embestir cuesta velocidad');
  assert.ok(race.drainEvents().some((event) => event.type === 'touch' && event.from === 'front'));
});

test('los rivales completan la carrera sin superponerse y los niveles van de menor a mayor', () => {
  const distances = {};
  for (const level of Object.keys(LEVELS)) {
    let seed = 7;
    const race = racing({ level }, () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; });
    let overlaps = 0;
    for (let t = 0; t < 70; t += FRAME) {
      race.update(FRAME, IDLE);
      for (const a of race.rivals) for (const b of race.rivals) {
        if (a.id < b.id && Math.abs(gapBetween(track, a.s, b.s)) < CAR_LENGTH - 0.5 && Math.abs(a.d - b.d) < CAR_WIDTH - 0.2) overlaps += 1;
      }
    }
    assert.equal(overlaps, 0, level);
    assert.ok(race.rivals.every((rival) => Math.abs(rival.d) <= HALF_WIDTH));
    distances[level] = Math.max(...race.rivals.map((rival) => rival.total));
  }
  assert.ok(distances.calm < distances.even && distances.even < distances.fierce);
});

test('ir pegado a un rival en la recta da rebufo; de costado, no', () => {
  const race = racing();
  for (let i = 0; i < 300; i++) race.update(FRAME, GAS);
  const { player } = race;
  for (const rival of race.rivals) Object.assign(rival, { s: (player.s + 900) % track.length });
  player.v = 70;
  assert.equal(race.findDraft(), 0);
  Object.assign(race.rivals[0], { s: (player.s + 14) % track.length, d: player.d });
  assert.ok(race.findDraft() > 0.6);
  race.rivals[0].d = player.d + 3;
  assert.equal(race.findDraft(), 0);
});
