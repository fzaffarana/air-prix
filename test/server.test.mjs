import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createGameServer } from '../server.mjs';

const PORT = 5397;
const base = `http://127.0.0.1:${PORT}`;
const motion = { type: 'motion', timestamp: 1, x: 0, y: 0, z: 0, side: 'left', pitch: 0.1, roll: 0.2, yaw: 0.3 };

async function boot(t, options = {}) {
  const folder = await mkdtemp(path.join(tmpdir(), 'air-prix-'));
  const dist = path.join(folder, 'dist');
  await mkdir(dist);
  await writeFile(path.join(dist, 'index.html'), '<h1>hola</h1>');
  await writeFile(path.join(folder, 'secreto.txt'), 'no');
  const launches = [];
  const server = createGameServer({ port: PORT, dist, launchBridge: async (endpoint, token) => { launches.push({ endpoint, token }); }, ...options });
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await rm(folder, { recursive: true }); });
  return { launches, server, dist };
}

/** Pedido crudo: fetch no deja falsificar Host ni normalizar rutas a mano. */
const raw = (options) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port: PORT, ...options }, (response) => { response.resume(); resolve(response.statusCode); });
  request.on('error', reject);
  request.end();
});

async function listen() {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/events`, { signal: controller.signal });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    close: () => controller.abort(),
    async next() {
      for (;;) {
        const match = buffer.match(/data: (.*)\n\n/);
        if (match) { buffer = buffer.slice(match.index + match[0].length); return JSON.parse(match[1]); }
        const { value, done } = await reader.read();
        if (done) throw Error('flujo cerrado');
        buffer += decoder.decode(value);
      }
    },
  };
}

test('solo el puente con su token puede mandar movimiento, y llega al navegador', async (t) => {
  const { launches } = await boot(t);
  const started = await fetch(`${base}/api/start-bridge`, { method: 'POST', headers: { 'X-Air-Client': '1' } });
  assert.equal(started.status, 200);
  const [{ endpoint, token }] = launches;
  assert.equal(endpoint, `${base}/api/motion`);
  const again = await fetch(`${base}/api/start-bridge`, { method: 'POST', headers: { 'X-Air-Client': '1' } });
  assert.equal(again.status, 429, 'no abre el puente dos veces seguidas');

  const stream = await listen();
  assert.deepEqual(await stream.next(), { type: 'status', state: 'offline' });
  const post = (body, auth = `Bearer ${token}`) => fetch(endpoint, { method: 'POST', headers: { Authorization: auth }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  assert.equal((await post(motion, 'Bearer falso')).status, 403);
  assert.equal((await post('{roto')).status, 400);
  assert.equal((await post({ ...motion, x: 'uno' })).status, 400);
  assert.equal((await post({ type: 'status', state: 'inventado' })).status, 400);
  assert.equal((await post('x'.repeat(5000))).status, 413);
  assert.equal((await post(motion)).status, 204);
  assert.deepEqual(await stream.next(), motion);
  stream.close();
});

test('si el puente calla, avisa que está desconectado', async (t) => {
  const { launches } = await boot(t, { silence: 200 });
  await fetch(`${base}/api/start-bridge`, { method: 'POST', headers: { 'X-Air-Client': '1' } });
  const stream = await listen();
  await stream.next();
  await fetch(launches[0].endpoint, { method: 'POST', headers: { Authorization: `Bearer ${launches[0].token}` }, body: JSON.stringify(motion) });
  assert.equal((await stream.next()).type, 'motion');
  // El latido del servidor no mantiene vivo el proceso de prueba: este temporizador sí.
  const keepAlive = setTimeout(() => {}, 5000);
  assert.deepEqual(await stream.next(), { type: 'status', state: 'offline' });
  clearTimeout(keepAlive);
  stream.close();
});

test('rechaza otros sitios, otros hosts y rutas fuera de dist', async (t) => {
  await boot(t);
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(`${base}/nada.js`)).status, 404);
  assert.equal((await fetch(`${base}/api/events`, { headers: { Origin: 'http://malo.com' } })).status, 403);
  assert.equal((await fetch(`${base}/api/start-bridge`, { method: 'POST' })).status, 403);
  assert.equal(await raw({ path: '/', headers: { Host: 'malo.com' } }), 403);
  assert.equal(await raw({ path: '/../secreto.txt' }), 404);
  assert.equal(await raw({ path: '/..%2fsecreto.txt' }), 403);
  assert.equal(await raw({ path: '/%' }), 400);
});

test('sirve los logos de los carteles con su tipo: con nosniff, otro tipo los dejaría sin cargar', async (t) => {
  const { dist } = await boot(t);
  await mkdir(path.join(dist, 'assets'));
  await writeFile(path.join(dist, 'assets/logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await writeFile(path.join(dist, 'assets/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  for (const [file, type] of [['logo.png', 'image/png'], ['logo.svg', 'image/svg+xml']]) {
    const response = await fetch(`${base}/assets/${file}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), type);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('si la app del puente no está compilada, explica cómo resolverlo', async (t) => {
  await boot(t, { launchBridge: async () => { throw Error('no existe'); } });
  const response = await fetch(`${base}/api/start-bridge`, { method: 'POST', headers: { 'X-Air-Client': '1' } });
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /build:native/);
});
