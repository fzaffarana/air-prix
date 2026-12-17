// Circuito: un polígono con esquinas redondeadas, remuestreado cada ~2 m.
// Ejes como en three.js: x = derecha del mapa, z = abajo. La largada está en (0, 0) mirando hacia -z.
// `d` es la distancia lateral al centro de la pista, positiva hacia la derecha del que maneja.
import { clamp, angleDelta } from './motion.js';

export const HALF_WIDTH = 7;
export const KERB = 1.2;
const STEP = 2;

const CORNERS = [
  { x: 0, z: -420, radius: 34 }, // 1: frenada fuerte después de la recta
  { x: 190, z: -350, radius: 62 }, // 2 y 3: enlazadas izquierda-derecha
  { x: 330, z: -520, radius: 50 },
  { x: 560, z: -440, radius: 92 }, // 4: rápida
  { x: 650, z: -180, radius: 25 }, // 5: horquilla
  { x: 470, z: -330, radius: 48 }, // 6
  { x: 330, z: -170, radius: 74 }, // 7: izquierda larga
  { x: 362, z: 64, radius: 32 }, // 8 y 9: chicana
  { x: 286, z: 128, radius: 32 },
  { x: 300, z: 336, radius: 42 }, // 10
  { x: 0, z: 304, radius: 44 }, // 11: entrada a la recta principal
];

/** Aceleración lateral máxima (m/s²): agarre mecánico más carga aerodinámica. */
export const lateralGrip = (v) => 17.5 + 0.0042 * v * v;
export const brakingPower = (v) => 15 + 0.0034 * v * v;
export const enginePower = (v) => Math.min(11.5 + 0.0034 * v * v, 880 / Math.max(v, 8));
export const drag = (v) => 0.00112 * v * v + 0.35;
export const TOP_SPEED = 91;

function roundedPolygon(corners, spacing) {
  const points = [];
  const n = corners.length;
  const cut = corners.map((corner, i) => {
    const before = corners[(i + n - 1) % n];
    const after = corners[(i + 1) % n];
    const inAngle = Math.atan2(corner.z - before.z, corner.x - before.x);
    const outAngle = Math.atan2(after.z - corner.z, after.x - corner.x);
    const turn = angleDelta(outAngle, inAngle);
    return { turn, inAngle, outAngle, tangent: corner.radius * Math.tan(Math.abs(turn) / 2) };
  });
  for (let i = 0; i < n; i++) {
    const corner = corners[i];
    const { turn, inAngle, outAngle, tangent } = cut[i];
    const entry = { x: corner.x - Math.cos(inAngle) * tangent, z: corner.z - Math.sin(inAngle) * tangent };
    const side = Math.sign(turn);
    const center = { x: entry.x - Math.sin(inAngle) * corner.radius * side, z: entry.z + Math.cos(inAngle) * corner.radius * side };
    const arcSteps = Math.ceil((Math.abs(turn) * corner.radius) / spacing);
    for (let k = 0; k < arcSteps; k++) {
      const angle = inAngle + (turn * k) / arcSteps;
      points.push({ x: center.x + Math.sin(angle) * corner.radius * side, z: center.z - Math.cos(angle) * corner.radius * side });
    }
    const next = corners[(i + 1) % n];
    const exit = { x: corner.x + Math.cos(outAngle) * tangent, z: corner.z + Math.sin(outAngle) * tangent };
    const nextEntry = { x: next.x - Math.cos(outAngle) * cut[(i + 1) % n].tangent, z: next.z - Math.sin(outAngle) * cut[(i + 1) % n].tangent };
    const straight = Math.hypot(nextEntry.x - exit.x, nextEntry.z - exit.z);
    const straightSteps = Math.ceil(straight / spacing);
    for (let k = 0; k < straightSteps; k++) {
      const t = k / straightSteps;
      points.push({ x: exit.x + (nextEntry.x - exit.x) * t, z: exit.z + (nextEntry.z - exit.z) * t });
    }
  }
  return points;
}

/** Promedio gaussiano circular: convierte el salto recta-arco en una transición progresiva. */
export function smoothLoop(values, sigma) {
  const n = values.length;
  const reach = Math.ceil(sigma * 3);
  const weights = [];
  let total = 0;
  for (let k = -reach; k <= reach; k++) {
    const w = Math.exp(-(k * k) / (2 * sigma * sigma));
    weights.push(w);
    total += w;
  }
  return values.map((_, i) => {
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += values[(i + k + n * 2) % n] * weights[k + reach];
    return sum / total;
  });
}

function resample(points, step) {
  const n = points.length;
  const along = [0];
  for (let i = 1; i <= n; i++) {
    const a = points[i - 1];
    const b = points[i % n];
    along.push(along[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const length = along[n];
  const count = Math.round(length / step);
  const out = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i * length) / count;
    while (along[j + 1] < s) j++;
    const t = (s - along[j]) / (along[j + 1] - along[j]);
    const a = points[j];
    const b = points[(j + 1) % n];
    out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  }
  return { points: out, length };
}

/** Curvatura con signo (1/m) de una poligonal cerrada; positiva = dobla a la derecha. */
function curvatureOf(xs, zs) {
  const n = xs.length;
  return xs.map((_, i) => {
    const a = (i + n - 1) % n;
    const b = (i + 1) % n;
    const inAngle = Math.atan2(zs[i] - zs[a], xs[i] - xs[a]);
    const outAngle = Math.atan2(zs[b] - zs[i], xs[b] - xs[i]);
    const chord = (Math.hypot(xs[i] - xs[a], zs[i] - zs[a]) + Math.hypot(xs[b] - xs[i], zs[b] - zs[i])) / 2;
    return angleDelta(outAngle, inAngle) / chord;
  });
}

/** Trazada de mínima curvatura: relaja desvíos laterales cada 8 m y después interpola. */
function racingLine(track) {
  const stride = 4;
  const m = Math.floor(track.count / stride);
  const limit = HALF_WIDTH - 1.4;
  const at = (k) => Math.round((k * track.count) / m) % track.count;
  const d = new Float64Array(m);
  const x = new Float64Array(m);
  const z = new Float64Array(m);
  for (let k = 0; k < m; k++) { x[k] = track.x[at(k)]; z[k] = track.z[at(k)]; }
  for (let pass = 0; pass < 900; pass++) {
    for (let k = 0; k < m; k++) {
      const i = at(k);
      const a = (k + m - 2) % m, b = (k + m - 1) % m, c = (k + 1) % m, e = (k + 2) % m;
      const tx = (-x[a] + 4 * x[b] + 4 * x[c] - x[e]) / 6;
      const tz = (-z[a] + 4 * z[b] + 4 * z[c] - z[e]) / 6;
      const move = (tx - x[k]) * track.nx[i] + (tz - z[k]) * track.nz[i];
      d[k] = clamp(d[k] + move * 0.8, -limit, limit);
      x[k] = track.x[i] + track.nx[i] * d[k];
      z[k] = track.z[i] + track.nz[i] * d[k];
    }
  }
  const full = Array.from({ length: track.count }, (_, i) => {
    const k = (i * m) / track.count;
    const a = Math.floor(k) % m;
    return d[a] + (d[(a + 1) % m] - d[a]) * (k - Math.floor(k));
  });
  return smoothLoop(full, 3);
}

/** Velocidad máxima en cada punto para una curvatura dada. */
function cornerSpeeds(curvature) {
  return curvature.map((k) => {
    const spare = Math.abs(k) - 0.0042;
    return spare > 0 ? Math.min(TOP_SPEED, Math.sqrt(17.5 / spare)) : TOP_SPEED;
  });
}

/** Baja la velocidad antes de cada curva según lo que alcanzan a hacer los frenos. */
function withBraking(speeds, spacing, effort) {
  const out = [...speeds];
  const n = out.length;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = out[(i + 1) % n];
      const reach = Math.sqrt(next * next + 2 * (brakingPower(next) * effort + drag(next)) * spacing);
      out[i] = Math.min(out[i], reach);
    }
  }
  return out;
}

function withEngine(speeds, spacing) {
  const out = [...speeds];
  const n = out.length;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const prev = out[(i + n - 1) % n];
      const reach = Math.sqrt(Math.max(0, prev * prev + 2 * (enginePower(prev) - drag(prev)) * spacing));
      out[i] = Math.min(out[i], reach);
    }
  }
  return out;
}

/** Máximo móvil circular: extiende cada curva hacia su entrada y su salida. */
function spread(values, before, after) {
  const n = values.length;
  return values.map((_, i) => {
    let best = 0;
    for (let k = -after; k <= before; k++) best = Math.max(best, values[(i + k + n) % n]);
    return best;
  });
}

export function buildTrack(corners = CORNERS) {
  const raw = roundedPolygon(corners, 1);
  const soft = { x: smoothLoop(raw.map((p) => p.x), 7), z: smoothLoop(raw.map((p) => p.z), 7) };
  const { points, length } = resample(raw.map((_, i) => ({ x: soft.x[i], z: soft.z[i] })), STEP);

  // El índice 0 es la línea de largada: el punto de la recta principal más cercano a (0, 0).
  let start = 0;
  points.forEach((p, i) => { if (Math.hypot(p.x, p.z) < Math.hypot(points[start].x, points[start].z)) start = i; });
  const ordered = points.map((_, i) => points[(i + start) % points.length]);

  const count = ordered.length;
  const track = { length, count, spacing: length / count, halfWidth: HALF_WIDTH };
  track.x = ordered.map((p) => p.x);
  track.z = ordered.map((p) => p.z);
  track.nx = [];
  track.nz = [];
  track.heading = [];
  for (let i = 0; i < count; i++) {
    const a = (i + count - 1) % count;
    const b = (i + 1) % count;
    const tx = track.x[b] - track.x[a];
    const tz = track.z[b] - track.z[a];
    const size = Math.hypot(tx, tz);
    track.nx.push(-tz / size);
    track.nz.push(tx / size);
    track.heading.push(Math.atan2(-tx, -tz)); // mismo signo que rotation.y en three.js
  }
  track.curvature = smoothLoop(curvatureOf(track.x, track.z), 1.5);

  track.line = racingLine(track);
  const lx = track.x.map((x, i) => x + track.nx[i] * track.line[i]);
  const lz = track.z.map((z, i) => z + track.nz[i] * track.line[i]);
  const corner = cornerSpeeds(smoothLoop(curvatureOf(lx, lz), 3));
  track.pace = withEngine(withBraking(corner, track.spacing, 0.9), track.spacing); // ritmo de referencia
  track.brakeLimit = withBraking(corner, track.spacing, 0.62); // margen cómodo para la ayuda visual

  // Escapatorias por afuera de cada curva; del lado de adentro alcanza con pasto.
  const right = track.curvature.map((k) => clamp((k - 0.004) / 0.008, 0, 1));
  const left = track.curvature.map((k) => clamp((-k - 0.004) / 0.008, 0, 1));
  track.runoffL = smoothLoop(spread(right, 8, 24), 6).map((w) => w * 9);
  track.runoffR = smoothLoop(spread(left, 8, 24), 6).map((w) => w * 9);
  track.wallL = track.runoffL.map((w) => HALF_WIDTH + KERB + 4.2 + w);
  track.wallR = track.runoffR.map((w) => HALF_WIDTH + KERB + 4.2 + w);
  track.kerbL = smoothLoop(spread(track.curvature.map((k) => (Math.abs(k) > 0.0055 ? 1 : 0)), 6, 10), 1).map((w) => w > 0.5);
  track.kerbR = track.kerbL;
  return track;
}

/** Interpola la pista en la distancia `s` (acepta valores fuera de 0…length). */
export function frameAt(track, s, out = {}) {
  const at = ((s % track.length) + track.length) % track.length / track.spacing;
  const a = Math.floor(at) % track.count;
  const b = (a + 1) % track.count;
  const t = at - Math.floor(at);
  const mix = (list) => list[a] + (list[b] - list[a]) * t;
  out.index = a;
  out.x = mix(track.x);
  out.z = mix(track.z);
  out.nx = mix(track.nx);
  out.nz = mix(track.nz);
  out.heading = track.heading[a] + angleDelta(track.heading[b], track.heading[a]) * t;
  out.curvature = mix(track.curvature);
  out.line = mix(track.line);
  out.pace = mix(track.pace);
  return out;
}

/** Proyecta un punto del mundo sobre la pista, buscando cerca del último índice conocido. */
export function project(track, x, z, hint, window = 12) {
  let best = Infinity;
  let index = hint;
  for (let k = -window; k <= window; k++) {
    const i = (hint + k + track.count) % track.count;
    const distance = (x - track.x[i]) ** 2 + (z - track.z[i]) ** 2;
    if (distance < best) { best = distance; index = i; }
  }
  const dx = x - track.x[index];
  const dz = z - track.z[index];
  // Tangente = normal girada 90°: lo que sobra a lo largo se suma a la distancia recorrida.
  const along = dx * track.nz[index] - dz * track.nx[index];
  const d = dx * track.nx[index] + dz * track.nz[index];
  return { index, s: index * track.spacing + along, d };
}

export function surfaceAt(track, index, d) {
  const out = Math.abs(d) - track.halfWidth;
  if (out <= 0) return 'track';
  if (out <= KERB) return (d > 0 ? track.kerbR : track.kerbL)[index] ? 'kerb' : 'grass';
  return out <= KERB + (d > 0 ? track.runoffR : track.runoffL)[index] ? 'runoff' : 'grass';
}

/** Distancia con signo entre dos posiciones de la vuelta, por el camino más corto. */
export function gapBetween(track, from, to) {
  const half = track.length / 2;
  return ((to - from + half) % track.length + track.length) % track.length - half;
}
