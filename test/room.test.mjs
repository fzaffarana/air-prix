import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN_MS, FLY_IN_MS, MAX_PLAYERS, RESULTS_MS, RoomCore, cleanName } from '../src/room.js';
import { buildTrack } from '../src/track.js';

const track = buildTrack();
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test('los nombres se limpian y nunca quedan vacíos', () => {
  assert.equal(cleanName('  Fabri   Z  ', 'x'), 'Fabri Z');
  assert.equal(cleanName('<script>alert(1)</script>', 'x'), 'scriptalert(1)');
  assert.equal(cleanName('   ', 'Piloto 2'), 'Piloto 2');
  assert.equal(cleanName('un nombre larguísimo de verdad', 'x').length, 14);
});

test('cuando todos confirman empieza la cuenta de 10 segundos, y se cancela si alguien se baja o entra', () => {
  const room = new RoomCore({ random });
  room.join('a', { name: 'Ana' }, 0);
  room.join('b', { name: 'Beto', control: 'head' }, 0);
  room.update('a', { ready: true }, 1000);
  assert.equal(room.phase, 'lobby', 'falta Beto');
  room.update('b', { ready: true }, 2000);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.startsAt, 2000 + COUNTDOWN_MS);
  room.update('b', { ready: false }, 3000);
  assert.equal(room.phase, 'lobby');
  room.update('b', { ready: true }, 4000);
  assert.equal(room.phase, 'countdown');
  room.join('c', { name: 'Caro' }, 5000);
  assert.equal(room.phase, 'lobby', 'entró alguien: tiene que confirmar');
  room.leave('c', 6000);
  assert.equal(room.phase, 'countdown', 'si se va, los que quedan ya estaban listos');
});

test('la sala admite cinco personas y completa la grilla con bots', () => {
  const room = new RoomCore({ random });
  for (let i = 0; i < MAX_PLAYERS; i++) assert.deepEqual(room.join(`p${i}`, { name: `P${i}` }, 0), { ok: true });
  assert.deepEqual(room.join('extra', {}, 0), { full: true });
  const colors = new Set([...room.players.values()].map((p) => p.color));
  assert.equal(colors.size, MAX_PLAYERS, 'cada uno con su color');

  const pair = new RoomCore({ random });
  pair.join('a', { name: 'Ana' }, 0);
  pair.join('b', { name: 'Ana' }, 0);
  pair.update('a', { ready: true }, 0);
  pair.update('b', { ready: true }, 0);
  const { cars } = pair.lobbyMessage().race;
  assert.equal(cars.length, 5);
  assert.equal(cars.filter((car) => !car.human).length, 3);
  assert.ok(cars.slice(0, 3).every((car) => !car.human), 'los bots largan adelante');
  assert.equal(new Set(cars.map((car) => car.short)).size, 5, 'abreviaturas distintas aunque se llamen igual');
  assert.equal(new Set(cars.map((car) => `${car.grid.s}|${car.grid.d}`)).size, 5, 'cada uno en su lugar de la grilla');
});

test('la carrera arranca en el horario anunciado, los bots corren y los humanos los ven', () => {
  const room = new RoomCore({ random });
  room.join('a', { name: 'Ana' }, 0);
  room.update('a', { ready: true }, 0);
  const { startsAt, lightsAt, goAt } = room.lobbyMessage().race;
  assert.equal(lightsAt, startsAt + FLY_IN_MS);
  assert.ok(goAt - lightsAt >= 4750 && goAt - lightsAt <= 6250, 'cinco luces y una espera al azar');
  assert.equal(room.tick(startsAt - 1), false);
  assert.equal(room.tick(startsAt), true);
  assert.equal(room.phase, 'race');
  const before = room.tickMessage(goAt).cars.map((car) => car[1]);
  for (let now = startsAt; now < goAt + 20_000; now += 50) {
    room.carState('a', { total: -40 + Math.max(0, now - goAt) / 1000 * 40, d: 1, v: 40, yaw: 0, steer: 0, brake: false }, now);
    room.tick(now);
  }
  const after = room.tickMessage(goAt + 20_000).cars;
  assert.ok(after.filter((car) => car[0].startsWith('bot')).every((car, i) => car[1] > before[i] + 400), 'los bots avanzan');
  assert.ok(Math.abs(after.find((car) => car[0] === 'a')[1] - 760) < 5, 'el humano queda donde dijo estar');
  assert.ok(JSON.stringify(room.tickMessage(goAt + 20_000)).length < 500, 'mensaje chico, 20 veces por segundo');
});

test('datos imposibles no mueven a nadie', () => {
  const room = new RoomCore({ random });
  room.join('a', {}, 0);
  room.update('a', { ready: true }, 0);
  room.tick(room.startsAt);
  room.carState('a', { total: 'mucho', d: 0, v: 0, yaw: 0, steer: 0 }, room.startsAt);
  room.carState('a', { total: 99999, d: 999, v: 999, yaw: 9, steer: 9 }, room.startsAt);
  const [, total, d, v] = room.tickMessage().cars.find((car) => car[0] === 'a');
  assert.ok(total <= 3 * track.length + 600.01 && Math.abs(d) <= 40 && v <= 120);
});

test('cuando terminan todos los humanos hay resultados, y después se vuelve a la sala', () => {
  const room = new RoomCore({ random });
  room.join('a', { name: 'Ana' }, 0);
  room.join('b', { name: 'Beto' }, 0);
  room.update('a', { ready: true }, 0);
  room.update('b', { ready: true }, 0);
  const { goAt } = room.race;
  room.tick(room.startsAt);
  room.carState('b', { total: 7000, d: 0, v: 50, yaw: 0, steer: 0 }, goAt + 169_000); // Beto sigue corriendo
  room.finished('a', 170, goAt + 170_000);
  assert.equal(room.phase, 'race', 'falta Beto');
  room.carState('b', { total: 7100, d: 0, v: 50, yaw: 0, steer: 0 }, goAt + 171_000);
  room.join('c', { name: 'Caro' }, goAt + 171_000);
  assert.equal(room.players.get('c').waiting, true, 'quien llega en plena carrera espera la próxima');
  room.finished('b', 1, goAt + 175_000);
  assert.equal(room.phase, 'results');
  const { results } = room.lobbyMessage();
  assert.equal(results.length, 5);
  assert.equal(results.find((r) => r.id === 'b').time, 20, 'un tiempo imposible se corrige');
  assert.ok(results.findIndex((r) => r.id === 'b') < results.findIndex((r) => r.id === 'a'));
  assert.equal(room.tick(goAt + 175_000 + RESULTS_MS), true);
  assert.equal(room.phase, 'lobby');
  assert.ok([...room.players.values()].every((p) => !p.ready && !p.waiting));
});

test('si se van todos los humanos la carrera termina, y si la sala queda vacía se reinicia', () => {
  const room = new RoomCore({ random });
  room.join('a', {}, 0);
  room.join('b', {}, 0);
  room.update('a', { ready: true }, 0);
  room.update('b', { ready: true }, 0);
  room.tick(room.startsAt);
  room.leave('a', room.startsAt + 1000);
  assert.equal(room.phase, 'race');
  room.leave('b', room.startsAt + 2000);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.players.size, 0);
});

test('una sala restaurada después de hibernar conserva a la gente y sus colores', () => {
  const room = new RoomCore({ random });
  room.restore({ id: 'a', name: 'Ana', control: 'head', ready: true, color: '#37a7e8' });
  room.join('b', { name: 'Beto' }, 0);
  const { players } = room.lobbyMessage();
  assert.equal(players.length, 2);
  assert.notEqual(players[1].color, '#37a7e8');
  room.update('b', { ready: true }, 0);
  assert.equal(room.phase, 'countdown');
});

test('los autos ajenos se interpolan entre estados y nunca se adelantan más de un cuarto de segundo', async () => {
  const { interpolate } = await import('../src/online.js');
  const snaps = [{ s: 1000, car: { total: 100, d: 0, v: 50, yaw: 0, steer: 0 } }, { s: 1100, car: { total: 105, d: 1, v: 50, yaw: 0.1, steer: 0.2 } }];
  const mid = interpolate(snaps, 1050);
  assert.equal(mid.total, 102.5);
  assert.equal(mid.d, 0.5);
  assert.equal(interpolate(snaps, 900).total, 100, 'antes del primero queda quieto');
  assert.equal(interpolate(snaps, 1200).total, 110, 'sin datos nuevos sigue a su velocidad');
  assert.equal(interpolate(snaps, 5000).total, 117.5, 'pero solo 250 ms');
  assert.equal(interpolate([], 1000), null);
});

test('si nadie corre de verdad (pantallas trabadas), la carrera se cierra sola y la sala vuelve a juntar gente', async () => {
  const { SILENT_MS } = await import('../src/room.js');
  const room = new RoomCore({ random });
  room.join('a', {}, 0);
  room.join('b', {}, 0);
  room.update('a', { ready: true }, 0);
  room.update('b', { ready: true }, 0);
  const { goAt } = room.race;
  room.tick(room.startsAt);
  // Ana corre; Beto quedó trabado y nunca manda su posición.
  for (let now = goAt; now < goAt + 30_000; now += 1000) {
    room.carState('a', { total: (now - goAt) / 20, d: 0, v: 50, yaw: 0, steer: 0 }, now);
    room.tick(now);
  }
  assert.equal(room.phase, 'race', 'mientras Ana corra, la carrera sigue');
  room.finished('a', 30, goAt + 30_000);
  assert.equal(room.phase, 'results', 'al llegar Ana no se espera a Beto');
  room.tick(goAt + 30_000 + 10_001);
  assert.equal(room.phase, 'lobby');

  // Nadie manda nada: a los SILENT_MS de la largada se cierra.
  const stuck = new RoomCore({ random });
  stuck.join('x', {}, 0);
  stuck.update('x', { ready: true }, 0);
  stuck.tick(stuck.startsAt);
  const go = stuck.race.goAt;
  stuck.tick(go + SILENT_MS - 1000);
  assert.equal(stuck.phase, 'race');
  stuck.tick(go + SILENT_MS + 100);
  assert.equal(stuck.phase, 'results');
});
