// Conexión con una sala online: reloj sincronizado con el servidor y autos ajenos interpolados.
// No toca el DOM: main.js decide qué mostrar.

const SEND_EVERY = 1000 / 15; // posición propia, 15 veces por segundo
const DELAY = 120; // los autos ajenos se dibujan un poquito en el pasado, para moverse suave
const KEEPALIVE = 25_000;

/** Interpola entre dos estados: así un auto que llega 15 veces por segundo se ve fluido a 120. */
export function interpolate(snapshots, time) {
  if (!snapshots.length) return null;
  let after = snapshots.findIndex((snap) => snap.s >= time);
  if (after === -1) {
    // Sin datos nuevos: se lo deja avanzar un ratito a su velocidad, nunca más de un cuarto de segundo.
    const last = snapshots.at(-1);
    const ahead = Math.min(time - last.s, 250) / 1000;
    return { ...last.car, total: last.car.total + last.car.v * ahead };
  }
  if (after === 0) return { ...snapshots[0].car };
  const a = snapshots[after - 1];
  const b = snapshots[after];
  const t = (time - a.s) / Math.max(1, b.s - a.s);
  const mix = (key) => a.car[key] + (b.car[key] - a.car[key]) * t;
  return { ...b.car, total: mix('total'), d: mix('d'), v: mix('v'), yaw: mix('yaw'), steer: mix('steer') };
}

export class OnlineSession {
  constructor({ url, room, onRoom = () => {}, onStatus = () => {} }) {
    this.url = `${url.replace(/\/$/, '')}/sala/${room}`;
    this.room = room;
    this.onRoom = onRoom;
    this.onStatus = onStatus;
    this.status = 'connecting';
    this.you = null;
    this.state = null; // último mensaje de sala
    // Reloj del servidor = performance.now() + offset. Hasta medirlo, vale el reloj de la compu
    // (sincronizado por internet, error típico de milisegundos): así una medición perdida nunca traba la largada.
    this.offset = Date.now() - performance.now();
    this.synced = false;
    this.bestRtt = Infinity;
    this.tracks = new Map(); // id → estados recientes, para interpolar
    this.lastSent = 0;
  }

  connect(hello) {
    this.hello = hello;
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.setStatus('open');
      this.send({ t: 'hello', ...hello });
      this.syncBurst();
      this.keepalive = setInterval(() => socket.readyState === 1 && socket.send('ping'), KEEPALIVE);
    };
    socket.onmessage = (event) => this.receive(event.data);
    socket.onclose = () => {
      clearInterval(this.keepalive);
      clearInterval(this.syncTimer);
      if (this.status !== 'full' && this.status !== 'left') this.setStatus('closed');
    };
  }

  setStatus(status) {
    this.status = status;
    this.onStatus(status);
  }

  receive(raw) {
    if (raw === 'pong') return;
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (message.t === 'welcome') this.you = message.you;
    if (message.t === 'full') this.setStatus('full');
    if (message.t === 'sync') this.adjustClock(message);
    if (message.t === 'tick') this.store(message);
    if (message.t === 'room') {
      const before = this.state?.phase;
      this.state = message;
      if (message.phase === 'countdown' && before !== 'countdown') this.syncBurst();
      if (message.phase !== 'race') this.tracks.clear();
      this.onRoom(message);
    }
  }

  /** Mitad del viaje de ida y vuelta: se queda con la medición más rápida, que es la más precisa. */
  adjustClock({ c, s }) {
    const now = performance.now();
    const rtt = now - c;
    if (rtt < 0 || rtt > 5000) return;
    if (rtt <= this.bestRtt * 1.2 || !this.synced) {
      this.bestRtt = Math.min(this.bestRtt, rtt);
      this.offset = s + rtt / 2 - now;
      this.synced = true;
    }
  }

  syncBurst() {
    clearInterval(this.syncTimer);
    let left = 6;
    this.syncTimer = setInterval(() => {
      if (left-- <= 0) { clearInterval(this.syncTimer); return; }
      this.send({ t: 'sync', c: performance.now() });
    }, 180);
  }

  serverNow() {
    return performance.now() + this.offset;
  }

  /** Pasa un horario del servidor al reloj local (performance.now). */
  toLocal(serverTime) {
    return serverTime - this.offset;
  }

  store({ s, cars }) {
    for (const [id, total, d, v, yaw, steer, brake, finished] of cars) {
      if (id === this.you) continue;
      const list = this.tracks.get(id) ?? [];
      if (list.length && list.at(-1).s >= s) continue;
      list.push({ s, car: { id, total, d, v, yaw, steer, brake: Boolean(brake), finished: Boolean(finished) } });
      while (list.length > 30) list.shift();
      this.tracks.set(id, list);
    }
  }

  /** Autos ajenos, interpolados para este instante. */
  remotes() {
    const time = this.serverNow() - DELAY;
    const out = new Map();
    for (const [id, list] of this.tracks) {
      const car = interpolate(list, time);
      if (car) out.set(id, car);
    }
    return out;
  }

  update(patch) { this.send({ t: 'update', ...patch }); }

  sendCar(car, now = performance.now()) {
    if (now - this.lastSent < SEND_EVERY) return;
    this.lastSent = now;
    this.send({ t: 'car', ...car });
  }

  finish(time) { this.send({ t: 'done', time }); }

  leave() {
    this.setStatus('left');
    clearInterval(this.keepalive);
    clearInterval(this.syncTimer);
    this.socket?.close(1000, 'Salió');
  }

  send(message) {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message));
  }
}
