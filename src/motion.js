// Señal de los AirPods: estado de la conexión, calibración y conversión de ángulos en control.
// Salvo `connectTracker`, nada de este archivo usa el navegador: se puede probar con `node --test`.

export const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
export const angleDelta = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
export const RAD = Math.PI / 180;

const AXES = ['roll', 'pitch', 'yaw'];
const SILENCE_MS = 900; // sin muestras durante este tiempo = señal perdida
const STILL_MS = 500; // para centrar alcanza con medio segundo quieto
const STILL_ANGLE = 3 * RAD;
const PATIENCE_MS = 2500; // si nunca se queda quieta, vale la postura más repetida
const QUIET_ZONE = 1.5 * RAD; // temblor normal de la postura

/** Postura típica de una tanda de muestras: la mediana de cada eje, que ignora gestos sueltos. */
export function typicalPose(samples) {
  const reference = samples.at(-1);
  return Object.fromEntries(AXES.map((axis) => {
    const turns = samples.map((s) => angleDelta(s[axis], reference[axis])).sort((m, n) => m - n);
    return [axis, reference[axis] + turns[turns.length >> 1]];
  }));
}

/** ¿La cabeza estuvo quieta en el eje que dobla? Mirar hacia otro lado no cuenta como movimiento. */
export function isStill(samples, axis) {
  const middle = typicalPose(samples)[axis];
  return samples.every((s) => Math.abs(angleDelta(s[axis], middle)) <= STILL_ANGLE);
}

/** Descarta la zona muerta y lleva el resto del ángulo a -1…1. */
export function mapAngle(angle, degrees) {
  const range = degrees * RAD;
  return Math.sign(angle) * clamp((Math.abs(angle) - QUIET_ZONE) / (range - QUIET_ZONE), 0, 1);
}

/** Giro del volante: -1 todo a la izquierda, 1 todo a la derecha. */
export function steeringInput(sample, center, { degrees = 14, invert = false, axis = 'roll' } = {}) {
  return mapAngle(angleDelta(sample[axis], center[axis]), degrees) * (invert ? 1 : -1);
}

export class HeadTracker {
  constructor({ now = () => performance.now(), onLost = () => {}, onCalibrated = () => {} } = {}) {
    this.now = now;
    this.onLost = onLost;
    this.onCalibrated = onCalibrated;
    this.state = 'offline';
    this.side = null;
    this.sample = null;
    this.recent = []; // últimas muestras, para poder centrar sin esperar
    this.center = null;
    this.manual = false; // true si el centro lo eligió la persona, no el juego
    this.calibration = null;
    this.lastMotion = -Infinity;
    this.lastTimestamp = -Infinity;
  }

  get live() {
    return this.state === 'streaming' && this.now() - this.lastMotion < SILENCE_MS;
  }

  get ready() {
    return this.live && Boolean(this.center) && !this.calibration;
  }

  receive(data) {
    if (data.type === 'status') {
      this.state = data.state;
      if (data.state !== 'streaming') this.lose();
      return;
    }
    if (data.type !== 'motion') return;
    if (![...AXES, 'timestamp'].every((key) => Number.isFinite(data[key]))) return;
    if (this.side !== null && this.side !== data.side) this.switchSide(data);
    else if (data.timestamp <= this.lastTimestamp) return;
    this.lastTimestamp = data.timestamp;
    this.lastMotion = this.now();
    this.state = 'streaming';
    this.side = data.side;
    this.sample = data;
    this.recent = this.recent.filter((s) => this.lastMotion - s.at <= PATIENCE_MS);
    this.recent.push({ ...data, at: this.lastMotion });
    if (this.calibration) this.settle();
  }

  /**
   * Los AirPods transmiten de a uno y cambian de lado por su cuenta. Cada oído calza con otro ángulo,
   * así que el centro se traslada: para el juego, la cabeza sigue donde estaba un instante antes.
   */
  switchSide(data) {
    const before = this.sample;
    if (this.center && before) {
      this.center = Object.fromEntries(AXES.map((axis) => [axis, data[axis] - angleDelta(before[axis], this.center[axis])]));
    }
    this.recent = [];
  }

  /**
   * Centra el volante en la postura actual. Espera medio segundo quieto, pero nunca falla:
   * si la persona no para de moverse usa su postura típica, que alcanza para jugar.
   */
  calibrate(axis = 'roll', { manual = false } = {}) {
    if (!this.live) return false;
    this.calibration = { started: this.now(), axis, manual };
    return true;
  }

  settle() {
    const { started, axis, manual } = this.calibration;
    const waited = this.lastMotion - started;
    if (waited < STILL_MS) return;
    const last = this.recent.filter((s) => this.lastMotion - s.at <= STILL_MS);
    const still = last.length >= 5 && isStill(last, axis);
    if (still || waited >= PATIENCE_MS) this.adopt(still ? last : this.recent, manual);
  }

  /** Centra en el acto, para corregir el volante en plena carrera. */
  recenter() {
    if (!this.live) return false;
    this.adopt(this.recent.filter((s) => this.lastMotion - s.at <= 150), true);
    return true;
  }

  adopt(samples, manual) {
    this.center = typicalPose(samples);
    this.manual = manual;
    this.calibration = null;
    this.onCalibrated(manual);
  }

  disconnect() {
    this.state = 'offline';
    this.lose();
  }

  /** Se llama en cada cuadro: detecta que la señal dejó de llegar sin aviso. */
  tick() {
    if (this.state === 'streaming' && !this.live) {
      this.state = 'waiting';
      this.lose();
    }
  }

  lose() {
    this.lastMotion = -Infinity;
    this.lastTimestamp = -Infinity; // un puente nuevo puede arrancar su reloj desde cero
    this.side = null;
    this.recent = [];
    this.center = null;
    this.manual = false;
    this.calibration = null;
    this.onLost();
  }
}

export function connectTracker(tracker, url = '/api/events') {
  const events = new EventSource(url);
  events.onmessage = (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    tracker.receive(data);
  };
  events.onerror = () => tracker.disconnect();
  window.addEventListener('pagehide', () => events.close());
}
