// Física del auto del jugador, en unidades reales (metros, segundos, m/s).
import { clamp, angleDelta } from './motion.js';
import { KERB, brakingPower, drag, enginePower, lateralGrip, project, surfaceAt, frameAt } from './track.js';

import { CAR_LENGTH, CAR_WIDTH } from './ai.js';

export { CAR_LENGTH, CAR_WIDTH };
const MIN_RADIUS = 9;
// El volante puede pedir más de lo que agarran las gomas: el auto dobla igual y lo paga con velocidad.
// Con la cabeza es mucho más amable que seguir de largo por haber entrado un poco pasado.
const OVERSTEER = 1.4;
const GEARS = [0, 22, 33, 44, 55, 66, 76, 84, 200]; // velocidad máxima de cada marcha, en m/s

const approach = (value, target, step) => value + clamp(target - value, -step, step);

export function createCar(track, s, d) {
  const at = frameAt(track, s);
  return {
    x: at.x + at.nx * d, z: at.z + at.nz * d, heading: at.heading,
    index: at.index, s: ((s % track.length) + track.length) % track.length, d, total: s,
    v: 0, steer: 0, throttle: 0, brake: 0, gear: 1, rpm: 0.2,
    grip: 0, surface: 'track', offtrack: 0, kerb: false, wall: 0, acceleration: 0,
  };
}

/**
 * Curvatura que pide el volante: lineal, y a fondo equivale a un poco más de lo que el auto puede doblar
 * a esa velocidad. La misma inclinación de cabeza sirve en la horquilla y en la recta.
 */
export function steeringCurvature(steer, v) {
  const limit = Math.min(1 / MIN_RADIUS, (lateralGrip(v) * OVERSTEER) / Math.max(v * v, 1));
  return clamp(steer, -1, 1) * limit;
}

export function stepCar(car, input, track, dt, { assist = true, draft = 0 } = {}) {
  car.wall = Math.max(0, car.wall - dt * 3);
  // Pedales y volante tienen recorrido: una tecla no llega a fondo en un cuadro.
  car.throttle = approach(car.throttle, input.throttle ? 1 : 0, dt * 6);
  car.brake = approach(car.brake, input.brake ? 1 : 0, dt * 8);
  car.steer += (clamp(input.steer, -1, 1) - car.steer) * (1 - Math.exp(-dt * 16));

  const lane = track.heading[car.index];
  const drift = angleDelta(car.heading, lane); // positivo = el auto apunta a la izquierda de la pista

  // Cada lado del auto puede estar sobre una superficie distinta.
  const left = surfaceAt(track, car.index, car.d - 0.8);
  const right = surfaceAt(track, car.index, car.d + 0.8);
  const grass = (Number(left === 'grass') + Number(right === 'grass')) / 2;
  const runoff = (Number(left === 'runoff') + Number(right === 'runoff')) / 2;
  car.surface = grass ? 'grass' : runoff ? 'runoff' : left === 'kerb' || right === 'kerb' ? 'kerb' : 'track';
  car.kerb = left === 'kerb' || right === 'kerb';
  car.offtrack = grass;
  const grip = 1 - grass * 0.42 - runoff * 0.08;

  const hold = lateralGrip(car.v) * grip * (1 - car.brake * 0.18); // aceleración lateral que aguantan las gomas
  let turn = -steeringCurvature(car.steer, car.v) * car.v;
  // La ayuda endereza el auto hacia la pista solo con el volante casi centrado: nunca pelea contra un giro.
  if (assist) turn -= drift * 1.7 * Math.max(0, 1 - Math.abs(car.steer) / 0.22) * clamp(car.v / 12, 0, 1);
  // Nunca se llega a quedar de costado: con la cabeza no hay forma cómoda de salir de un trompo.
  if (Math.abs(drift) > 0.7) turn -= (drift - Math.sign(drift) * 0.7) * 6;
  turn = clamp(turn, -(hold * OVERSTEER) / Math.max(car.v, 4), (hold * OVERSTEER) / Math.max(car.v, 4));
  const lateral = Math.abs(turn * car.v);
  car.grip = clamp(lateral / Math.max(hold, 1), 0, 1);

  let acceleration = car.throttle * enginePower(car.v) * (1 - grass * 0.45);
  acceleration -= car.brake * brakingPower(car.v) * grip;
  acceleration -= drag(car.v) * (1 - draft * 0.34);
  acceleration -= (1 - car.throttle) * (1 - car.brake) * 2.4; // freno motor
  acceleration -= car.grip ** 2 * 3; // las gomas frenan al doblar al límite
  acceleration -= Math.max(0, lateral - hold) * 0.9; // y más todavía si se les pide de más
  acceleration -= grass * (3 + car.v * 0.16) + runoff * (0.8 + car.v * 0.035);
  car.acceleration = acceleration;
  const before = car.v;
  car.v = Math.max(0, car.v + acceleration * dt);
  if (car.v < 0.4 && !car.throttle) car.v = 0;

  car.heading += turn * dt;
  const travel = ((before + car.v) / 2) * dt;
  car.x -= Math.sin(car.heading) * travel;
  car.z -= Math.cos(car.heading) * travel;
  locate(car, track);
  hitWalls(car, track);
  shift(car);
}

function locate(car, track) {
  const at = project(track, car.x, car.z, car.index);
  let moved = at.s - car.s;
  if (moved > track.length / 2) moved -= track.length;
  if (moved < -track.length / 2) moved += track.length;
  car.total += moved;
  car.s = ((at.s % track.length) + track.length) % track.length;
  car.index = at.index;
  car.d = at.d;
}

function hitWalls(car, track) {
  const limitR = track.wallR[car.index] - CAR_WIDTH / 2;
  const limitL = track.wallL[car.index] - CAR_WIDTH / 2;
  if (car.d <= limitR && car.d >= -limitL) return;
  const side = car.d > 0 ? 1 : -1;
  const lane = track.heading[car.index];
  const drift = angleDelta(car.heading, lane);
  const into = Math.max(0, car.v * Math.sin(-drift * side)); // velocidad contra el muro
  const target = side > 0 ? limitR : -limitL;
  car.x += track.nx[car.index] * (target - car.d);
  car.z += track.nz[car.index] * (target - car.d);
  car.d = target;
  if (into > 0.2) {
    car.heading = lane + side * Math.min(0.06, Math.abs(drift) * 0.2);
    car.v *= 1 - clamp(0.05 + into / 22, 0, 0.72);
    car.wall = Math.max(car.wall, clamp(into / 12, 0.25, 1));
  }
}

function shift(car) {
  while (car.gear < 8 && car.v > GEARS[car.gear]) car.gear++;
  while (car.gear > 1 && car.v < GEARS[car.gear - 1] - 4) car.gear--;
  const low = GEARS[car.gear - 1] * 0.82;
  const high = car.gear === 8 ? 92 : GEARS[car.gear];
  const target = car.gear === 1 && car.v < 4 ? 0.25 + car.throttle * 0.45 : 0.42 + 0.58 * clamp((car.v - low) / (high - low), 0, 1);
  car.rpm += (target - car.rpm) * 0.35;
}

/** Mientras el semáforo está en rojo el motor sube de vueltas pero el auto no se mueve. */
export function revInPlace(car, input, dt) {
  car.throttle = approach(car.throttle, input.throttle ? 1 : 0, dt * 6);
  car.brake = approach(car.brake, input.brake ? 1 : 0, dt * 8);
  car.steer += (clamp(input.steer, -1, 1) - car.steer) * (1 - Math.exp(-dt * 11));
  car.rpm += (0.22 + car.throttle * 0.62 - car.rpm) * (1 - Math.exp(-dt * 5));
}

/** Manejo automático: lleva el auto por la trazada, para la vuelta de honor y las pruebas. */
export function autopilot(car, track, pace = 0.8) {
  const ahead = frameAt(track, car.s + 7 + car.v * 0.32);
  const targetX = ahead.x + ahead.nx * ahead.line;
  const targetZ = ahead.z + ahead.nz * ahead.line;
  const wanted = Math.atan2(-(targetX - car.x), -(targetZ - car.z));
  const error = angleDelta(wanted, car.heading);
  const reach = Math.hypot(targetX - car.x, targetZ - car.z);
  const curvature = (-2 * Math.sin(error)) / Math.max(reach, 4);
  const steer = clamp(curvature / Math.abs(steeringCurvature(1, car.v)), -1, 1);
  const target = frameAt(track, car.s + car.v * 0.1).pace * pace;
  return { steer, throttle: car.v < target - 0.4, brake: car.v > target + 1.5 };
}

export { KERB };
