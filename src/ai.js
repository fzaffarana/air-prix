// Piloto de los rivales y choques entre autos, en coordenadas de pista.
// Lo usan el juego (carrera contra bots) y el servidor de salas online, así los bots manejan igual en los dos.
import { clamp } from './motion.js';
import { HALF_WIDTH, brakingPower, drag, enginePower, frameAt, gapBetween } from './track.js';

export const CAR_LENGTH = 5.4;
export const CAR_WIDTH = 1.9;
export const LANE_LIMIT = HALF_WIDTH - 1.2;

/**
 * Avanza un bot `dt` segundos. `others` son los demás autos ({ s, d, v }), humanos incluidos.
 * `reference` es la distancia recorrida por quien el bot "persigue" para la banda elástica.
 */
export function driveBot(bot, others, track, { dt, reference, catchUp, merge = true, cruise = false }) {
  const at = frameAt(track, bot.total, (bot.at ??= {}));

  // Banda elástica suave: la carrera sigue cerca aunque alguien se escape.
  const lead = (reference - bot.total) / 160;
  const elastic = 1 + clamp(lead, -1.6, 1) * catchUp;
  let target = at.pace * (cruise ? 0.6 : bot.pace * elastic);

  // En la largada cada uno sostiene su carril y después busca la trazada.
  const blend = merge ? clamp((bot.total - 60) / 170, 0, 1) : 1;
  const line = bot.grid + (at.line + bot.bias - bot.grid) * blend;
  let lane = line;
  for (const other of others) {
    const near = gapBetween(track, bot.s, other.s);
    if (near < CAR_LENGTH * 0.9 || near > 9 + bot.v * 0.42) continue;
    const closing = bot.v - other.v;
    if (Math.abs(other.d - lane) < 2.5 && (closing > -1 || near < 12)) {
      // Elige el lado con más lugar y lo sostiene para no zigzaguear.
      if (!bot.dodge) bot.dodge = other.d > 0 ? -1 : 1;
      if (Math.abs(other.d + bot.dodge * 2.7) > LANE_LIMIT) bot.dodge *= -1;
      lane = other.d + bot.dodge * 2.7;
    }
    if (near < CAR_LENGTH + 3 + Math.max(0, closing) * 0.55 && Math.abs(other.d - bot.d) < CAR_WIDTH + 0.3) {
      target = Math.min(target, Math.max(other.v - 1, 6));
    }
  }
  if (Math.abs(lane - line) < 0.6) bot.dodge = 0;

  // Con un auto al lado se respeta su espacio aunque la trazada pida cerrarse.
  for (const other of others) {
    if (Math.abs(gapBetween(track, bot.s, other.s)) > CAR_LENGTH + 1.2) continue;
    if (other.d > bot.d) lane = Math.min(lane, other.d - 2.35);
    else lane = Math.max(lane, other.d + 2.35);
  }
  lane = clamp(lane, -LANE_LIMIT, LANE_LIMIT);
  const before = bot.d;
  bot.d += clamp((lane - bot.d) * 1.8, -4.2, 4.2) * dt * clamp(bot.v / 14, 0, 1);
  bot.slide = (bot.d - before) / Math.max(dt, 1e-4);
  const change = clamp(target - bot.v, -brakingPower(bot.v) * dt, (enginePower(bot.v) * 0.97 - drag(bot.v)) * dt);
  bot.braking = change < -6 * dt;
  bot.v = Math.max(0, bot.v + change);
  // Por adentro de la curva se recorre menos camino que por el centro.
  bot.total += (bot.v * dt) / Math.max(0.5, 1 - bot.d * at.curvature);
  bot.s = ((bot.total % track.length) + track.length) % track.length;
}

/**
 * Choques: separa cada par de autos superpuestos por el lado que menos se pisan.
 * `move(car, along, across)` aplica el corrimiento; `fixed(car)` marca autos que nadie puede empujar
 * (en una carrera online, cada jugador mueve solo su auto: los ajenos los mueve su dueño).
 * `touch(a, b, kind, strength)` avisa cada contacto.
 */
export function separateCars(cars, track, { move, fixed = () => false, touch = () => {} }) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const along = gapBetween(track, a.s, b.s);
      const across = b.d - a.d;
      const overlapLong = CAR_LENGTH - 0.3 - Math.abs(along);
      const overlapSide = CAR_WIDTH - Math.abs(across);
      if (overlapLong <= 0 || overlapSide <= 0) continue;
      const lockA = fixed(a);
      const lockB = fixed(b);
      if (lockA && lockB) continue;
      // Si uno no se puede mover, el otro absorbe todo el corrimiento.
      const shareA = lockA ? 0 : lockB ? 1 : 0.5;
      const shareB = 1 - shareA;
      if (overlapSide < overlapLong * 0.6) {
        const push = (overlapSide + 0.04) * (across >= 0 ? 1 : -1);
        if (shareA) move(a, 0, -push * shareA);
        if (shareB) move(b, 0, push * shareB);
        touch(a, b, 'side', 0.35 + Math.min(0.3, overlapSide));
      } else {
        const rear = along > 0 ? a : b;
        const front = along > 0 ? b : a;
        const closing = Math.max(0, rear.v - front.v);
        const shared = (rear.v + front.v) / 2;
        if (!fixed(rear)) rear.v = Math.max(0, Math.min(rear.v, shared - closing * 0.12 - 0.5));
        if (!fixed(front)) front.v = Math.max(front.v, shared);
        const shareRear = rear === a ? shareA : shareB;
        if (shareRear) move(rear, -overlapLong * shareRear, 0);
        if (1 - shareRear) move(front, overlapLong * (1 - shareRear), 0);
        touch(rear, front, 'bump', clamp(0.3 + closing / 14, 0.3, 1));
      }
    }
  }
}
