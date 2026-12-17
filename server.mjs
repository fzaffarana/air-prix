// Servidor local de Air Prix: entrega el juego compilado, abre el puente de los AirPods
// y reenvía cada muestra de movimiento al navegador por Server-Sent Events. Solo escucha en loopback.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';

const root = fileURLToPath(new URL('.', import.meta.url));
const BRIDGE_APP = path.join(root, 'native/build/Air Prix Motion.app');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};

const openBridge = (endpoint, token) => new Promise((resolve, reject) => {
  execFile('/usr/bin/open', [BRIDGE_APP, '--args', endpoint, token], (error) => (error ? reject(error) : resolve()));
});

export function createGameServer({ port, launchBridge = openBridge, dist = path.join(root, 'dist'), silence = 3000 }) {
  const origin = `http://127.0.0.1:${port}`;
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const token = randomBytes(32).toString('hex');
  const clients = new Set();
  let lastBridge = 0;
  let lastLaunch = 0;
  let status = { type: 'status', state: 'offline' };

  const broadcast = (data) => {
    for (const client of clients) {
      if (client.writableLength > 65536) { client.destroy(); clients.delete(client); }
      else client.write(`data: ${JSON.stringify(data)}\n\n`);
    }
  };

  async function receiveMotion(req, res) {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(403).end(); return; }
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) { res.writeHead(413).end(); return; }
    }
    try {
      const data = JSON.parse(body);
      if (data.type === 'motion') {
        if (!['x', 'y', 'z', 'timestamp'].every((key) => Number.isFinite(data[key]))) throw Error('Muestra inválida');
        status = { type: 'status', state: 'streaming' };
      } else if (data.type === 'status' && ['waiting', 'streaming', 'denied', 'error'].includes(data.state)) {
        status = data;
      } else throw Error('Mensaje inválido');
      lastBridge = Date.now();
      broadcast(data);
      res.writeHead(204).end();
    } catch { res.writeHead(400).end(); }
  }

  async function startBridge(req, res) {
    if (req.headers['x-air-client'] !== '1') { res.writeHead(403).end(); return; }
    if (Date.now() - lastLaunch < 3000) { res.writeHead(429).end(); return; }
    lastLaunch = Date.now();
    let answer = [200, { ok: true }];
    try { await launchBridge(`${origin}/api/motion`, token); }
    catch { answer = [500, { error: 'No se pudo abrir Air Prix Motion. Ejecutá npm run build:native.' }]; }
    res.writeHead(answer[0], { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(answer[1]));
  }

  async function serveFile(req, res, pathname) {
    const file = path.resolve(dist, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!file.startsWith(dist + path.sep)) { res.writeHead(403).end(); return; }
    try {
      const bytes = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch { res.writeHead(404).end('Not found'); }
  }

  const server = http.createServer(async (req, res) => {
    // Sin estas dos comprobaciones, cualquier página abierta en el navegador podría leer el sensor.
    if (!hosts.includes(req.headers.host)) { res.writeHead(403).end(); return; }
    if (req.headers.origin && !hosts.some((host) => req.headers.origin === `http://${host}`)) { res.writeHead(403).end(); return; }
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, origin).pathname); }
    catch { res.writeHead(400).end(); return; }
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(status)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (pathname === '/api/start-bridge' && req.method === 'POST') { await startBridge(req, res); return; }
    if (pathname === '/api/motion' && req.method === 'POST') { await receiveMotion(req, res); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    await serveFile(req, res, pathname);
  });

  const heartbeat = setInterval(() => {
    if (lastBridge && Date.now() - lastBridge > silence && status.state !== 'offline') {
      status = { type: 'status', state: 'offline' };
      broadcast(status);
    }
    for (const client of clients) client.write(': heartbeat\n\n');
  }, 1000);
  heartbeat.unref();
  server.on('close', () => clearInterval(heartbeat));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 5178);
  const server = createGameServer({ port });
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `El puerto ${port} está ocupado. Probá con PORT=${port + 10} npm start.` : error.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`Air Prix: http://127.0.0.1:${port}`));
}
