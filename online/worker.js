// Servidor de salas: recibe los WebSockets y los conecta con la lógica de src/room.js.
// Cada sala es un Durable Object: un proceso único por nombre de sala, que existe mientras haya gente.
import { DurableObject } from 'cloudflare:workers';
import { RoomCore } from '../src/room.js';

const TICK_MS = 50; // 20 veces por segundo
const MESSAGE_LIMIT = 2048;
const RATE_LIMIT = 60; // mensajes por segundo por jugador

export class Sala extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new RoomCore({ laps: Number(env.LAPS) || undefined }); // LAPS solo para pruebas locales
    this.loop = null;
    this.counters = new Map();
    // Si la sala hibernó, la gente sigue conectada: se rearma con lo que guarda cada socket.
    for (const ws of ctx.getWebSockets()) {
      const player = ws.deserializeAttachment();
      if (player?.id && player.name) this.core.restore(player);
    }
    // El latido de los navegadores se contesta sin despertar a la sala.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch() {
    if (this.ctx.getWebSockets().length >= 8) return new Response('Sala llena', { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: crypto.randomUUID().slice(0, 8) });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MESSAGE_LIMIT) { ws.close(1009, 'Mensaje inválido'); return; }
    const me = ws.deserializeAttachment();
    if (!this.allow(me.id)) { ws.close(1008, 'Demasiados mensajes'); return; }
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    const now = Date.now();
    switch (message.t) {
      case 'hello': {
        const answer = this.core.join(me.id, message, now);
        if (answer.full) { this.send(ws, { t: 'full' }); ws.close(1000, 'Sala llena'); return; }
        this.send(ws, { t: 'welcome', you: me.id });
        break;
      }
      case 'update':
        this.core.update(me.id, { name: message.name, control: message.control, ready: message.ready }, now);
        break;
      case 'sync':
        this.send(ws, { t: 'sync', c: message.c, s: Date.now() });
        return;
      case 'car':
        this.core.carState(me.id, message, now);
        return;
      case 'done':
        this.core.finished(me.id, message.time, now);
        break;
      default:
        return;
    }
    this.changed();
  }

  async webSocketClose(ws) { this.drop(ws); }
  async webSocketError(ws) { this.drop(ws); }

  drop(ws) {
    const { id } = ws.deserializeAttachment() ?? {};
    if (!id || !this.core.players.has(id)) return;
    this.core.leave(id, Date.now());
    this.counters.delete(id);
    this.changed();
  }

  /** Avisa a todos y prende o apaga el reloj de la sala según la fase. */
  changed() {
    for (const ws of this.ctx.getWebSockets()) {
      const { id } = ws.deserializeAttachment() ?? {};
      const player = this.core.players.get(id);
      if (player) ws.serializeAttachment({ id, name: player.name, control: player.control, ready: player.ready, color: player.color });
    }
    this.broadcast(this.core.lobbyMessage());
    const running = this.core.phase !== 'lobby';
    if (running && !this.loop) this.loop = setInterval(() => this.step(), TICK_MS);
    // Sin reloj corriendo, la sala puede hibernar y no consume nada mientras la gente espera.
    if (!running && this.loop) { clearInterval(this.loop); this.loop = null; }
  }

  step() {
    const now = Date.now();
    const changed = this.core.tick(now);
    if (this.core.phase === 'race') this.broadcast(this.core.tickMessage(now));
    if (changed) this.changed();
  }

  allow(id) {
    const second = Math.floor(Date.now() / 1000);
    const counter = this.counters.get(id);
    if (!counter || counter.second !== second) { this.counters.set(id, { second, count: 1 }); return true; }
    counter.count += 1;
    return counter.count <= RATE_LIMIT;
  }

  send(ws, message) {
    try { ws.send(JSON.stringify(message)); } catch { /* el socket ya se cerró */ }
  }

  broadcast(message) {
    const text = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(text); } catch { /* el socket ya se cerró */ }
    }
  }
}

/**
 * Solo páginas conocidas pueden abrir salas (las de la Mac siempre). Un `*` en ORIGINS vale por
 * cualquier tramo de letras, números y guiones: así entran las vistas previas de Vercel.
 * Sin Origin (scripts, pruebas) no hay página que proteger.
 */
function allowed(origin, env) {
  if (!origin) return true;
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return true;
  return String(env.ORIGINS ?? '').split(/\s+/).filter(Boolean).some((pattern) => {
    const regex = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[a-z0-9-]+')}$`);
    return regex.test(origin);
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const match = pathname.match(/^\/sala\/([a-z0-9-]{1,24})$/);
    if (!match) return new Response('Air Prix · salas online', { status: pathname === '/' ? 200 : 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Esta dirección espera un WebSocket.', { status: 426 });
    if (!allowed(request.headers.get('Origin'), env)) return new Response('Página no autorizada.', { status: 403 });
    return env.SALAS.get(env.SALAS.idFromName(match[1])).fetch(request);
  },
};
