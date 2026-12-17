import test from 'node:test';
import assert from 'node:assert/strict';
import { HeadTracker, RAD, angleDelta, isStill, steeringInput, typicalPose } from '../src/motion.js';

const neutral = { roll: 0, pitch: 0, yaw: 0 };
const sample = (timestamp, pose = {}, side = 'right') => ({ type: 'motion', timestamp, side, ...neutral, ...pose });

/** Tracker con reloj manual y `feed` para mandarle segundos de muestras a 33 por segundo, como llegan de verdad. */
function setup() {
  let time = 0;
  let lost = 0;
  let calibrated = 0;
  const tracker = new HeadTracker({ now: () => time, onLost: () => { lost += 1; }, onCalibrated: () => { calibrated += 1; } });
  const feed = (seconds, pose = () => ({}), side) => {
    for (let i = 0; i < seconds * 33; i++) { time += 30; tracker.receive(sample(time / 1000, pose(time / 1000), side)); tracker.tick(); }
  };
  return { tracker, feed, wait: (ms) => { time += ms; tracker.tick(); }, get lost() { return lost; }, get calibrated() { return calibrated; } };
}
const degrees = (tracker, axis = 'roll') => angleDelta(tracker.sample[axis], tracker.center[axis]) / RAD;

test('el volante ignora el temblor, satura a fondo y respeta inversión y cruce de ±π', () => {
  assert.equal(Math.abs(steeringInput({ ...neutral, roll: 1.4 * RAD }, neutral)), 0);
  assert.equal(steeringInput({ ...neutral, roll: -40 * RAD }, neutral), 1, 'inclinar a la derecha dobla a la derecha');
  assert.equal(steeringInput({ ...neutral, roll: -40 * RAD }, neutral, { invert: true }), -1);
  const half = steeringInput({ ...neutral, roll: -10.75 * RAD }, neutral, { degrees: 20 });
  assert.ok(Math.abs(half - 0.5) < 1e-9, 'a mitad de recorrido gira la mitad');
  assert.equal(steeringInput({ ...neutral, roll: -14 * RAD }, neutral), 1, 'por defecto, 14° alcanzan para doblar a fondo');
  assert.ok(steeringInput({ ...neutral, roll: -10 * RAD }, neutral, { degrees: 12 }) > steeringInput({ ...neutral, roll: -10 * RAD }, neutral, { degrees: 30 }));
  assert.equal(steeringInput({ ...neutral, yaw: -40 * RAD }, neutral, { axis: 'yaw' }), 1);
  assert.ok(Math.abs(angleDelta(-Math.PI + 0.01, Math.PI - 0.01) - 0.02) < 1e-10);
  assert.ok(Math.abs(steeringInput({ ...neutral, roll: -Math.PI + 0.01 }, { ...neutral, roll: Math.PI - 0.01 })) < 0.01);
});

test('la postura típica ignora un gesto suelto y funciona cruzando ±π', () => {
  const pose = typicalPose([0.1, 0.11, 0.1, 0.9, 0.1].map((roll) => ({ ...neutral, roll })));
  assert.ok(Math.abs(pose.roll - 0.1) < 1e-9);
  const wrapped = typicalPose([Math.PI - 0.01, -Math.PI + 0.01, Math.PI - 0.01].map((yaw) => ({ ...neutral, yaw })));
  assert.ok(Math.abs(angleDelta(wrapped.yaw, Math.PI - 0.01)) < 1e-9);
});

test('mirar hacia otro lado no cuenta como movimiento: solo importa el eje que dobla', () => {
  const looking = Array.from({ length: 15 }, (_, i) => ({ roll: 0.01, pitch: i * 0.03, yaw: i * 0.05 }));
  assert.equal(isStill(looking, 'roll'), true);
  assert.equal(isStill(looking, 'yaw'), false);
});

test('con la cabeza quieta centra en medio segundo', () => {
  const rig = setup();
  assert.equal(rig.tracker.calibrate(), false, 'sin señal no hay qué centrar');
  rig.feed(0.3, () => ({ roll: 0.2 }));
  rig.tracker.calibrate();
  assert.equal(rig.tracker.ready, false);
  rig.feed(0.6, () => ({ roll: 0.2 }));
  assert.equal(rig.tracker.ready, true);
  assert.ok(Math.abs(degrees(rig.tracker)) < 1e-6);
  assert.equal(rig.tracker.manual, false);
});

test('aunque la persona no pare de moverse, centrar nunca falla ni tarda más de tres segundos', () => {
  // Amplitudes medidas con AirPods reales: roll ±8°, yaw ±13°.
  for (let phase = 0; phase < 6; phase += 0.25) {
    const rig = setup();
    const restless = (t) => ({ roll: (3 + Math.sin(t * 2.1 + phase) * 6 + Math.sin(t * 5.3) * 3) * RAD, pitch: Math.sin(t * 1.7) * 5 * RAD, yaw: Math.sin(t * 2.9 + phase) * 13 * RAD });
    rig.feed(0.5, restless);
    rig.tracker.calibrate();
    rig.feed(3, restless);
    assert.equal(rig.tracker.ready, true);
    assert.ok(Math.abs(rig.tracker.center.roll / RAD - 3) < 9, 'el centro queda dentro de lo que se movió');
  }
});

test('el centro elegido a mano se distingue del automático, y recentrar es inmediato', () => {
  const rig = setup();
  rig.feed(0.3);
  rig.tracker.calibrate('roll', { manual: true });
  rig.feed(0.6);
  assert.equal(rig.tracker.manual, true);
  rig.feed(0.4, () => ({ roll: 0.3 }));
  assert.ok(Math.abs(degrees(rig.tracker) - 0.3 / RAD) < 1e-6);
  assert.equal(rig.tracker.recenter(), true);
  assert.ok(Math.abs(degrees(rig.tracker)) < 1e-6, 'sin esperar ninguna muestra más');
});

test('si cambia el auricular que transmite, el volante queda donde estaba', () => {
  const rig = setup();
  rig.feed(0.3);
  rig.tracker.calibrate();
  rig.feed(0.6);
  rig.feed(0.3, () => ({ roll: -0.1, pitch: 0.05 }));
  const before = [degrees(rig.tracker), degrees(rig.tracker, 'pitch')];
  // El otro oído calza con otros ángulos, y su reloj puede venir atrasado.
  rig.tracker.receive(sample(0.001, { roll: 0.25, pitch: -0.3, yaw: 2 }, 'left'));
  assert.equal(rig.tracker.side, 'left');
  assert.equal(rig.tracker.ready, true);
  assert.equal(rig.lost, 0, 'no pausa la carrera');
  assert.ok(Math.abs(degrees(rig.tracker) - before[0]) < 1e-6);
  assert.ok(Math.abs(degrees(rig.tracker, 'pitch') - before[1]) < 1e-6);
});

test('silencio o desconexión descartan el centro y avisan una vez', () => {
  for (const cut of [(rig) => rig.wait(1000), (rig) => rig.tracker.disconnect(), (rig) => rig.tracker.receive({ type: 'status', state: 'waiting' })]) {
    const rig = setup();
    rig.feed(0.2);
    rig.tracker.calibrate();
    rig.feed(0.8);
    assert.equal(rig.tracker.ready, true);
    cut(rig);
    assert.equal(rig.tracker.ready, false);
    assert.equal(rig.tracker.center, null);
    assert.equal(rig.tracker.recenter(), false);
    assert.equal(rig.lost, 1);
  }
});

test('un puente reiniciado vuelve a transmitir aunque su reloj arranque de cero', () => {
  const rig = setup();
  rig.feed(1);
  rig.tracker.disconnect();
  rig.tracker.receive(sample(0.01));
  assert.equal(rig.tracker.live, true);
  rig.tracker.receive(sample(0.005, { roll: 1 }));
  assert.equal(rig.tracker.sample.roll, 0, 'las muestras viejas se ignoran');
});
