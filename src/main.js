import '@fontsource-variable/bricolage-grotesque/standard.css';
import '@fontsource-variable/dm-sans';
import './style.css';
import { HeadTracker, RAD, angleDelta, clamp, connectTracker, steeringInput } from './motion.js';
import { buildTrack, gapBetween } from './track.js';
import { Race } from './race.js';
import { createScene } from './scene.js';
import { createAudio } from './audio.js';
import { OnlineSession } from './online.js';
import { loadLogos } from './brands.js';

const $ = (id) => document.getElementById(id);
const app = $('app');

// ---------- Preferencias: se guardan en este navegador. El centro de la cabeza, no. ----------
const STORE = 'air-prix';
const DEFAULTS = { version: 2, name: '', mode: 'head', degrees: 14, axis: 'roll', invert: false, assist: true, guide: true, level: 'even', laps: 3, muted: false, record: null };
const settings = { ...DEFAULTS, ...readStore() };
// Antes el volante pedía 20° para doblar a fondo y resultaba lento: quien tenía ese valor pasa al nuevo.
if ((settings.version ?? 1) < 2) {
  if (settings.degrees === 20) settings.degrees = DEFAULTS.degrees;
  settings.version = 2;
}
function readStore() {
  try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; }
}
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch { /* modo privado: no pasa nada */ }
}
if (!settings.name) settings.name = `Piloto ${Math.floor(10 + Math.random() * 90)}`;

// ---------- Salas online ----------
// El servidor de salas vive en Cloudflare; el link de invitación apunta siempre a la página pública.
const params = new URLSearchParams(location.search);
const SALAS_URL = params.get('servidor') || import.meta.env.VITE_SALAS_URL || 'wss://air-prix-salas.fzaffarana.workers.dev';
const PUBLIC_URL = import.meta.env.VITE_PUBLIC_URL || 'https://air-prix.vercel.app'; // invitaciones desde la Mac
// Publicada en internet no hay app puente: los AirPods solo andan con el juego abierto desde la propia Mac.
const LOCAL = ['127.0.0.1', 'localhost'].includes(location.hostname);
if (!LOCAL && !readStore().mode) settings.mode = 'keys';
const roomFromUrl = () => (params.get('sala') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
let roomName = roomFromUrl() || 'general';
let online = null; // sesión con la sala, mientras se juega online
let onlineNote = '';
let startedRace = null; // horario de la carrera online que ya se largó acá
let finalResults = null; // tabla que manda la sala al terminar

const track = buildTrack();
const race = new Race(track);
const audio = createAudio();
audio.setMuted(settings.muted);
Object.assign(race.options, { laps: settings.laps, level: settings.level, assist: settings.assist });
race.reset();

const tracker = new HeadTracker({
  onLost: () => { if (settings.mode === 'head' && pause()) signalCut = true; },
  onCalibrated: (manual) => { if (manual) { announce('Volante centrado.'); audio.ready(); } },
});

let scene = null;
let loading = true;
let pauseReason = '';
let signalCut = false; // la pausa la provocó la señal, no la persona
let opening = 0; // hasta cuándo esperar a que abra la app puente
let connectNote = '';
let keySteer = 0;
let lastFrame = performance.now();
let lastUI = 0;
let bannerTimer = 0;
let lastGear = 1;
let lastTick = 0;
let spaceHeld = false;
const keys = new Set();

const announce = (message) => { $('announcement').textContent = message; };
const decimal = (n, digits) => n.toFixed(digits).replace('.', ',');
function clockText(seconds, digits = 3) {
  const scale = 10 ** digits;
  const total = Math.round(seconds * scale) / scale;
  const minutes = Math.floor(total / 60);
  return `${minutes}:${decimal(total - minutes * 60, digits).padStart(digits + 3, '0')}`;
}

const byHead = () => settings.mode === 'head';
const controlReady = () => !byHead() || tracker.live;
const canDrive = () => Boolean(scene) && controlReady();
/** El volante se centra solo, salvo que la persona ya haya elegido su centro. */
function centerWheel() {
  if (byHead() && !tracker.manual) tracker.calibrate(settings.axis);
}

// ---------- Acciones ----------
function pause(reason = 'Cuando estés listo, volvés a la pista.') {
  if (!race.pause()) return false;
  pauseReason = reason;
  signalCut = false;
  keys.clear();
  updateUI(true);
  return true;
}

function start() {
  if (!canDrive() || race.active) return;
  audio.unlock();
  document.activeElement?.blur?.();
  closePanels();
  clearBanner();
  keys.clear();
  keySteer = 0;
  lastGear = 1;
  Object.assign(race.options, { laps: settings.laps, level: settings.level, assist: settings.assist });
  const flight = scene.inside ? 0.3 : 2.1;
  race.start(flight);
  centerWheel();
  scene.enter(flight, () => restart($('visor'), 'blink'));
  announce('A la grilla. Esperá que se apaguen las luces.');
  updateUI(true);
}

function resume() {
  if (race.phase !== 'paused' || !canDrive()) return;
  audio.unlock();
  document.activeElement?.blur?.();
  closePanels();
  keys.clear();
  race.resume(3);
  centerWheel();
  lastTick = 4;
  updateUI(true);
}

function quit() {
  race.reset();
  scene?.leave();
  clearBanner();
  updateUI(true);
}

/** En carrera centra en el acto, sin frenar; en pantalla espera a que mires al frente. */
function calibrate() {
  if (!byHead() || !tracker.live) return;
  if (race.active) {
    tracker.recenter();
    banner('Volante centrado', { seconds: 0.9 });
  } else tracker.calibrate(settings.axis, { manual: true });
  updateUI(true);
}

function changeMode(mode) {
  if (race.active) return;
  settings.mode = mode;
  tracker.calibration = null;
  keys.clear();
  save();
  online?.update({ control: mode });
  updateUI(true);
}

async function connect() {
  opening = performance.now() + 8000;
  connectNote = 'Aceptá el permiso de movimiento y volvé al juego.';
  updateUI(true);
  try {
    const response = await fetch('/api/start-bridge', { method: 'POST', headers: { 'X-Air-Client': '1' } });
    if (!response.ok) throw Error(response.status === 429 ? 'Esperá un momento y reintentá.' : 'No se pudo abrir la app. Ejecutá npm start.');
  } catch (error) {
    opening = 0;
    connectNote = error instanceof TypeError ? 'No hay servidor local. Ejecutá npm start.' : error.message;
  }
  updateUI(true);
}

function toggleSound() {
  settings.muted = !settings.muted;
  audio.setMuted(settings.muted);
  save();
  updateUI(true);
}

function setPanel(panel, button, open) {
  if (open) pause(panel === 'settings' ? 'Ajustá el manejo y después continuá.' : undefined);
  $(panel).hidden = !open;
  $(button).setAttribute('aria-expanded', String(open));
}
function closePanels() {
  setPanel('settings', 'settings-button', false);
  setPanel('help', 'help-button', false);
}

// ---------- Carteles de carrera ----------
function restart(element, className) {
  element.classList.remove(className);
  void element.offsetWidth; // reinicia la animación aunque ya estuviera puesta
  element.classList.add(className);
}
function banner(text, { small = '', tone = '', seconds = 1.7 } = {}) {
  const element = $('banner');
  element.textContent = text;
  if (small) element.append(Object.assign(document.createElement('small'), { textContent: small }));
  element.dataset.tone = tone;
  element.hidden = true;
  void element.offsetWidth;
  element.hidden = false;
  bannerTimer = seconds;
}
function clearBanner() {
  bannerTimer = 0;
  $('banner').hidden = true;
}

const ORDINAL = ['', 'Primero', 'Segundo', 'Tercero', 'Cuarto', 'Quinto', 'Sexto', 'Séptimo', 'Octavo'];

function handleEvents() {
  for (const event of race.drainEvents()) {
    if (event.type === 'light') { audio.light(); updateUI(true); }
    if (event.type === 'go') {
      audio.go();
      banner('¡Largaron!', { tone: 'good', seconds: 1.1 });
      announce('¡Largaron!');
    }
    if (event.type === 'gain') { audio.gain(); banner(`▲ ${event.position}.º`, { tone: 'good', seconds: 1 }); }
    if (event.type === 'loss') { audio.loss(); banner(`▼ ${event.position}.º`, { seconds: 1 }); }
    if (event.type === 'wall' || event.type === 'touch') audio.hit(event.strength);
    if (event.type === 'lap') {
      audio.lap(event.best);
      checkRecord(event.time);
      banner(event.last ? 'Última vuelta' : `Vuelta ${race.lap}`, { small: `${clockText(event.time)}${event.best && race.lapTimes.length > 1 ? ' · tu mejor vuelta' : ''}`, seconds: 2.6 });
      announce(`${event.last ? 'Última vuelta' : `Vuelta ${race.lap}`}. Vas ${race.position}.º`);
    }
    if (event.type === 'finish') {
      if (race.online) online?.finish(race.result.time);
      checkRecord(race.lapTimes.at(-1));
      clearBanner();
      audio.finish(event.position <= 3);
      announce(`Terminaste ${event.position}.º en ${clockText(race.result.time)}.`);
      updateUI(true);
    }
  }
}

/** Vuelve la torre, el mapa y los autos al estado del modo solo. */
function backToSolo() {
  race.reset();
  scene?.setRivals(race.rivals);
  scene?.leave();
  buildTower();
  drawMap();
  startedRace = null;
}

function enterOnline(room = roomName) {
  if (online) return;
  if (race.phase !== 'idle') backToSolo(); // una carrera solo en pausa o terminada no puede quedar colgada
  roomName = room;
  history.replaceState(null, '', `?sala=${roomName}`);
  onlineNote = '';
  finalResults = null;
  online = new OnlineSession({
    url: SALAS_URL, room: roomName,
    onRoom: (message) => roomChanged(message),
    onStatus: (status) => {
      if (status === 'closed') {
        onlineNote = 'Se cortó la conexión con la sala.';
        if (online) online.state = null; // una cuenta regresiva vieja no tiene que largar nada
        if (race.online && race.active) {
          for (const rival of race.rivals) { rival.gone = true; rival.lost = true; } // sin datos, mejor no mostrar autos congelados
          banner('Se cortó la conexión', { small: 'Seguís corriendo solo', tone: 'bad', seconds: 3 });
        }
      }
      if (status === 'full') onlineNote = 'La sala está llena: son cinco como máximo. Probá con otra sala.';
      updateUI(true);
    },
  });
  online.connect({ name: settings.name, control: settings.mode });
  updateUI(true);
}

function leaveOnline() {
  online?.leave();
  online = null;
  history.replaceState(null, '', location.pathname);
  if (race.online) backToSolo();
  updateUI(true);
}

/** Un piloto de la sala, o null si todavía no llegó la bienvenida. */
const me = () => online?.state?.players.find((p) => p.id === online.you) ?? null;

function toggleReady() {
  const player = me();
  if (!player || !online) return;
  audio.unlock();
  online.update({ ready: !player.ready });
}

function roomChanged(message) {
  const ready = me()?.ready;
  if (message.phase === 'countdown' && ready) {
    centerWheel(); // diez segundos mirando la pantalla: el mejor momento para centrar el volante
    audio.tick();
  }
  if (message.phase === 'results' && message.results) {
    finalResults = message.results;
    if (race.online && race.phase !== 'finished') race.phase = 'finished'; // la sala cerró la carrera
  }
  if (message.phase === 'lobby' && race.online && race.phase === 'finished') {
    // La sala volvió a juntar gente: la tabla final queda hasta que la persona la cierre.
  }
  updateUI(true);
}

/** Larga la carrera online con los datos que mandó la sala al empezar la cuenta. */
function startOnlineRace(info) {
  if (startedRace === info.startsAt || !info.cars.some((car) => car.id === online.you)) return;
  if (race.phase !== 'idle') backToSolo();
  startedRace = info.startsAt;
  finalResults = null;
  audio.unlock();
  document.activeElement?.blur?.();
  closePanels();
  clearBanner();
  keys.clear();
  keySteer = 0;
  lastGear = 1;
  race.options.assist = settings.assist;
  race.startOnline({ cars: info.cars, laps: info.laps, me: online.you, lightsAt: online.toLocal(info.lightsAt), goAt: online.toLocal(info.goAt) });
  scene.setRivals(race.rivals);
  buildTower();
  drawMap();
  const flight = Math.max(0.3, (online.toLocal(info.lightsAt) - performance.now()) / 1000 - 0.2);
  scene.enter(flight, () => restart($('visor'), 'blink'));
  announce('A la grilla. Esperá que se apaguen las luces.');
  updateUI(true);
}

function closeResults() {
  finalResults = null;
  backToSolo();
  updateUI(true);
}

function invite() {
  // Desde la página publicada vale su propia dirección; desde la Mac, la pública (127.0.0.1 no le sirve a nadie más).
  const link = `${LOCAL ? PUBLIC_URL : location.origin}/?sala=${roomName}`;
  navigator.clipboard?.writeText(link).then(
    () => { onlineNote = `Link copiado: ${link}`; updateUI(true); },
    () => { onlineNote = `Compartí este link: ${link}`; updateUI(true); },
  );
}

function checkRecord(time) {
  if (settings.record !== null && time >= settings.record) return;
  settings.record = time;
  save();
}

// ---------- Torre de posiciones y mapa ----------
const rows = new Map();
/** Arma la torre para los autos de esta carrera: cambian entre el modo solo y cada carrera online. */
function buildTower() {
  rows.clear();
  $('tower').replaceChildren();
  const order = race.standings();
  $('tower').style.setProperty('--rows', order.length);
  for (const car of order) {
    const row = document.createElement('li');
    row.style.setProperty('--team', car.color);
    if (car.you) row.className = 'you';
    row.innerHTML = `<b></b><i></i><span></span><small></small>`;
    row.children[2].textContent = car.short;
    $('tower').append(row);
    rows.set(car.short, { row, position: row.children[0], gap: row.children[3] });
  }
}
buildTower();

function updateTower() {
  const order = race.standings();
  const mine = order.findIndex((car) => car.you);
  order.forEach((car, i) => {
    if (!rows.has(car.short)) return;
    const { row, position, gap } = rows.get(car.short);
    row.style.transform = `translateY(${i * 27}px)`;
    position.textContent = car.position;
    // Solo importan el de adelante y el de atrás.
    gap.textContent = Math.abs(i - mine) === 1 && race.phase === 'racing' && race.time > 2 ? `${decimal(Math.abs(car.gap), 1)} s` : '';
  });
}

const dots = [];
function drawMap() {
  const svg = $('map');
  const margin = 24;
  const minX = Math.min(...track.x) - margin;
  const minZ = Math.min(...track.z) - margin;
  svg.setAttribute('viewBox', `${minX} ${minZ} ${Math.max(...track.x) + margin - minX} ${Math.max(...track.z) + margin - minZ}`);
  const points = track.x.map((x, i) => `${x.toFixed(1)},${track.z[i].toFixed(1)}`).join(' ');
  svg.innerHTML = `<polygon class="road" points="${points}"/><polygon class="lane" points="${points}"/><path class="start" d="M-26 0H26"/>`;
  dots.length = 0;
  for (const car of [...race.rivals.map((r) => r.chip ?? r.color), '#ffcf24']) {
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('fill', car);
    dot.setAttribute('r', dots.length === race.rivals.length ? 22 : 13);
    svg.append(dot);
    dots.push(dot);
  }
}
drawMap();

function updateMap() {
  race.rivals.forEach((rival, i) => {
    const index = Math.floor(rival.s / track.spacing) % track.count;
    dots[i].style.display = rival.gone ? 'none' : '';
    dots[i].setAttribute('transform', `translate(${track.x[index].toFixed(1)} ${track.z[index].toFixed(1)})`);
  });
  dots.at(-1).setAttribute('transform', `translate(${race.player.x.toFixed(1)} ${race.player.z.toFixed(1)})`);
}

// ---------- Interfaz ----------
const STATES = { offline: 'AirPods sin conectar', waiting: 'Esperando tus AirPods', streaming: 'Movimiento en vivo', denied: 'Falta permiso de movimiento', error: 'Error de movimiento' };
const SIDES = { left: 'izquierdo', right: 'derecho' };

/** Qué dice y qué hace el botón principal: siempre es el próximo paso. */
function nextStep(go) {
  if (loading) return { label: 'Armando el circuito…' };
  if (online && race.phase === 'finished' && race.online) return { label: 'Volver a la sala', run: closeResults };
  if (online && !race.active) return onlineStep();
  if (controlReady()) return { label: go, run: scene && (race.phase === 'paused' ? resume : start) };
  return airpodsStep();
}

/** Pasos para que lleguen los datos de los AirPods. */
function airpodsStep() {
  if (!LOCAL) return { label: 'AirPods: solo desde tu Mac' };
  if (opening > performance.now()) return { label: 'Abriendo la app…' };
  if (tracker.state === 'waiting') return { label: 'Esperando los AirPods…' };
  if (tracker.state === 'denied') return { label: 'Falta un permiso' };
  return { label: 'Conectar AirPods', run: connect };
}

function onlineStep() {
  if (online.status === 'connecting') return { label: 'Entrando a la sala…' };
  if (online.status === 'full') return { label: 'Sala llena' };
  if (online.status === 'closed') return { label: 'Reconectar', run: () => { const room = roomName; online = null; enterOnline(room); } };
  if (!controlReady()) return airpodsStep();
  const player = me();
  const state = online.state;
  if (!player || !state) return { label: 'Entrando a la sala…' };
  if (state.phase === 'results') return { label: 'Nueva carrera en unos segundos…' };
  if (player.waiting) return { label: 'Carrera en curso…' };
  if (state.phase === 'countdown') return { label: player.ready ? 'No estoy listo' : 'Estoy listo', run: toggleReady };
  if (state.phase !== 'lobby') return { label: 'Carrera en curso…' };
  return { label: player.ready ? 'Listo ✓ · tocá para esperar' : 'Estoy listo', run: toggleReady };
}

function headNote() {
  if (!LOCAL) return 'Los AirPods necesitan la app de tu Mac: abrí el juego con npm start. Acá se juega con teclado.';
  if (tracker.calibration) return 'Mirá al frente…';
  if (tracker.live) return tracker.manual ? 'Centro elegido por vos. Vale hasta que se corte la señal.' : 'Se centra solo al largar. Tocá acá si querés ajustarlo.';
  if (tracker.state === 'waiting') return 'Conectalos a esta Mac y ponételos.';
  if (tracker.state === 'denied') return 'Habilitá Air Prix Motion en Ajustes del Sistema → Privacidad y seguridad → Movimiento y fitness.';
  return connectNote || 'Tu postura cómoda es el centro.';
}

function instruction() {
  if (loading) return 'Armando el circuito…';
  if (race.phase === 'paused') return controlReady() ? 'Espacio para continuar.' : 'Sin señal. También podés seguir con el teclado.';
  if (race.phase === 'finished') return race.online ? 'La sala vuelve a juntar gente: confirmá para otra carrera.' : 'Podés cambiar los ajustes antes de la próxima.';
  if (online) return byHead() && !tracker.live ? 'Conectá los AirPods, o elegí Teclado.' : '';
  if (!byHead()) return 'Doblás con ← y →. Acelerás con ↑ y frenás con ↓.';
  return tracker.live ? 'Incliná la cabeza y mirá cómo doblan las ruedas.' : 'Conectá los AirPods para doblar con la cabeza, o elegí Teclado.';
}

function overlayText() {
  if (race.phase === 'paused') {
    const reason = !signalCut ? pauseReason : controlReady() ? 'Volvió la señal. Al continuar, mirá al frente: el volante se centra solo.' : 'Se cortó la señal de los AirPods. Apenas vuelva, seguís desde acá.';
    return ['CARRERA EN PAUSA', 'Auto en boxes.', reason];
  }
  if (race.online) {
    const mine = finalResults?.find((r) => r.id === online?.you);
    const position = mine?.position ?? race.result?.position ?? race.position;
    const title = position === 1 ? '¡Ganaste!' : position <= 3 ? `¡Podio! ${ORDINAL[position]}.` : `${ORDINAL[position]}.`;
    const copy = finalResults ? 'Resultado final de la sala.' : 'Esperando que lleguen los demás…';
    return [`CARRERA ONLINE${race.result ? ` · ${clockText(race.result.time)}` : ''}`, title, copy];
  }
  const { position, time } = race.result;
  const title = position === 1 ? '¡Ganaste!' : position <= 3 ? `¡Podio! ${ORDINAL[position]}.` : `${ORDINAL[position]}.`;
  const climbed = 8 - position;
  const copy = climbed > 0 ? `Largaste último y pasaste a ${climbed === 1 ? 'un rival' : `${climbed} rivales`}.` : 'Los rivales te ganaron esta vez. En Ajustes podés hacerlos más tranquilos.';
  return [`BANDERA A CUADROS · ${clockText(time)}`, title, copy];
}

function updateOnlineResults() {
  const list = finalResults ?? race.standings().map((car) => ({ ...car, name: car.you ? settings.name : car.short, time: null, id: car.you ? online?.you : car.short }));
  $('online-results').replaceChildren(...list.map((car) => {
    const row = document.createElement('li');
    if (car.id === online?.you) row.className = 'you';
    row.style.setProperty('--car', car.color);
    row.innerHTML = '<b></b><i></i><span></span><small></small>';
    row.children[0].textContent = car.position;
    row.children[2].textContent = `${car.name}${car.human ? '' : ' (bot)'}`;
    row.children[3].textContent = car.left ? 'abandonó' : car.time === null || car.time === undefined ? '—' : clockText(car.time);
    return row;
  }));
}

function updateLobby() {
  const state = online?.state;
  $('room-name').textContent = roomName;
  const players = state?.players ?? [];
  const slots = Array.from({ length: state?.max ?? 5 }, (_, i) => players[i] ?? null);
  $('lobby-list').replaceChildren(...slots.map((player) => {
    const row = document.createElement('li');
    if (!player) {
      row.className = 'bot';
      row.innerHTML = '<i style="--car:#d9cdec"></i><b>Lugar libre</b><small></small><em>bot</em>';
      return row;
    }
    row.className = `${player.ready ? 'ready' : ''} ${player.id === online.you ? 'you' : ''}`;
    row.style.setProperty('--car', player.color);
    row.innerHTML = '<i></i><b></b><small></small><em></em>';
    row.children[1].textContent = player.id === online.you ? `${player.name} (vos)` : player.name;
    row.children[2].textContent = player.control === 'head' ? 'AirPods' : 'Teclado';
    row.children[3].textContent = player.waiting ? 'próxima' : player.ready ? 'listo' : 'esperando';
    return row;
  }));
  let note = onlineNote;
  const counting = !note && state?.phase === 'countdown';
  $('lobby').classList.toggle('counting', counting);
  if (counting) {
    const left = Math.max(0, Math.ceil((state.startsAt - online.serverNow()) / 1000));
    $('lobby-note').innerHTML = `<strong>${left}</strong><span>${byHead() ? 'Mirá al frente: se centra el volante.' : 'Preparate: largan cuando se apaguen las luces.'}</span>`;
    return;
  }
  if (!note) {
    const free = Math.max(0, (state?.max ?? 5) - players.length);
    note = state?.phase === 'results' ? 'Terminó la carrera. En unos segundos se puede confirmar la próxima.'
      : state?.phase === 'race' ? 'Hay una carrera en curso. Entrás en la próxima.'
      : `Cuando todos estén listos, la carrera arranca en 10 segundos.${free ? ` ${free === 1 ? 'El lugar libre lo ocupa un bot' : `Los ${free} lugares libres los ocupan bots`}.` : ''}`;
  }
  $('lobby-note').textContent = note;
}

function updateResults() {
  const { laps, best } = race.result;
  const cells = laps.map((time, i) => [`Vuelta ${i + 1}`, clockText(time), time === best]);
  if (race.reaction !== null) cells.push(['Reacción', `${decimal(race.reaction, 3)} s`, false]);
  $('results').replaceChildren(...cells.map(([label, value, highlight]) => {
    const cell = document.createElement('div');
    if (highlight) cell.className = 'best';
    cell.append(Object.assign(document.createElement('dt'), { textContent: label }), Object.assign(document.createElement('dd'), { textContent: value }));
    return cell;
  }));
}

function updateUI(force = false) {
  const now = performance.now();
  if (!force && now - lastUI < 80) return;
  lastUI = now;
  const { phase } = race;
  const head = byHead();
  app.dataset.phase = phase;

  $('intro').hidden = phase !== 'idle' || Boolean(online);
  $('lobby').hidden = phase !== 'idle' || !online;
  if (!$('lobby').hidden) updateLobby();
  $('online').hidden = Boolean(online);
  // Se larga a la hora anunciada, o apenas la sala avisa que empezó: lo que llegue primero.
  const info = online?.state?.race;
  // Si la sala ya avisó que empezó, se larga aunque el reloj local diga otra cosa.
  const due = info && (online.state.phase === 'race' || (online.state.phase === 'countdown' && online.serverNow() >= info.startsAt - 30));
  if (due && !(race.online && race.active) && online.status === 'open') startOnlineRace(info);
  $('mission-laps').textContent = `${settings.laps} ${settings.laps === 1 ? 'VUELTA' : 'VUELTAS'}`;
  $('lights').hidden = phase !== 'grid';
  [...$('lights').children].forEach((light, i) => light.classList.toggle('on', i < race.lights));
  const lobbyCount = phase === 'idle' && online?.state?.phase === 'countdown' && online.state.race
    ? Math.max(0, Math.ceil((online.state.race.startsAt - online.serverNow()) / 1000)) : null;
  $('countdown').hidden = phase !== 'resuming' && lobbyCount === null;
  if (lobbyCount !== null) $('countdown').textContent = lobbyCount;
  $('live-tip').hidden = !(phase === 'grid' && race.lights === 0) && !(phase === 'racing' && race.time > 1.4 && race.time < 8 && $('banner').hidden);
  $('live-tip').innerHTML = phase === 'grid' ? (tracker.calibration && head ? 'Mirá al frente: se centra el volante' : 'Esperá que se apaguen las cinco luces')
    : `${head ? 'Incliná la cabeza para doblar' : '<kbd>←</kbd> <kbd>→</kbd> para doblar'} · <kbd>↑</kbd> acelera · <kbd>↓</kbd> frena`;

  $('pause').hidden = !race.active || Boolean(race.online); // en online no hay pausa
  $('sound').setAttribute('aria-pressed', String(settings.muted));
  $('sound').setAttribute('aria-label', settings.muted ? 'Activar sonido' : 'Silenciar');

  const shown = phase === 'paused' || phase === 'finished';
  $('overlay').hidden = !shown;
  if (shown) {
    [$('overlay-kicker').textContent, $('overlay-title').textContent, $('overlay-copy').textContent] = overlayText();
    $('results').hidden = phase !== 'finished' || race.online;
    $('online-results').hidden = phase !== 'finished' || !race.online;
    if (phase === 'finished') { if (race.online) updateOnlineResults(); else updateResults(); }
  }
  $('resume').hidden = $('quit').hidden = phase !== 'paused';
  $('retry').hidden = phase !== 'finished';
  for (const [id, go] of [['resume', 'Continuar'], ['retry', race.online ? 'Volver a la sala' : 'Otra carrera'], ['start', phase === 'finished' ? 'Otra carrera' : 'A la grilla']]) {
    const step = id === 'start' && phase === 'paused' ? { label: go } : nextStep(go);
    $(id).disabled = !step.run || race.active;
    (id === 'start' ? $(id).firstElementChild : $(id)).textContent = step.label;
  }

  $('head-mode').setAttribute('aria-pressed', String(head));
  $('keys-mode').setAttribute('aria-pressed', String(!head));
  $('calibrate').disabled = !head || !tracker.live || Boolean(tracker.calibration);
  $('calibrate').firstChild.textContent = tracker.calibration?.manual ? 'Centrando… ' : 'Calibrar centro ';
  $('calibration-label').textContent = head ? headNote() : 'Con las flechas o A y D.';
  $('connect').hidden = !head || !['waiting', 'denied', 'error'].includes(tracker.state);
  $('signal-label').textContent = !head ? 'Control con teclado' : tracker.live ? `Señal en vivo · ${SIDES[tracker.side] ?? 'AirPods'}` : STATES[tracker.state] ?? 'Sin señal';
  $('signal-dot').classList.toggle('connected', !head || tracker.live);
  $('instruction').textContent = instruction();

  $('lap').innerHTML = `${race.lap}<small>/${race.laps}</small>`;
  $('time').textContent = clockText(race.time, 1);
  $('best-label').textContent = race.bestLap === null && settings.record !== null ? 'RÉCORD' : 'MEJOR';
  const best = race.bestLap ?? settings.record;
  $('best').textContent = best === null ? '–' : clockText(best);
  updateTower();
  updateMap();
}

function syncSettings() {
  $('degrees').value = settings.degrees;
  $('degrees-value').textContent = `${settings.degrees}°`;
  $('axis').value = settings.axis;
  $('level').value = settings.level;
  $('laps').value = String(settings.laps);
  for (const key of ['invert', 'assist', 'guide']) $(key).checked = settings[key];
}

// ---------- Eventos ----------
$('head-mode').onclick = () => changeMode('head');
$('keys-mode').onclick = () => changeMode('keys');
$('calibrate').onclick = calibrate;
$('connect').onclick = connect;
for (const id of ['start', 'retry', 'resume']) $(id).onclick = () => nextStep('').run?.();
$('quit').onclick = quit;
$('online').onclick = () => enterOnline();
$('leave-room').onclick = leaveOnline;
$('invite').onclick = invite;
$('new-room').onclick = () => { leaveOnline(); enterOnline(Math.random().toString(36).slice(2, 8)); };
$('player-name').value = settings.name;
let renameTimer = 0;
$('player-name').oninput = (event) => {
  settings.name = event.target.value.trim().slice(0, 14) || settings.name;
  save();
  clearTimeout(renameTimer);
  renameTimer = setTimeout(() => online?.update({ name: settings.name }), 400);
};
$('pause').onclick = () => pause();
$('sound').onclick = toggleSound;
$('settings-button').onclick = () => setPanel('settings', 'settings-button', $('settings').hidden);
$('help-button').onclick = () => setPanel('help', 'help-button', $('help').hidden);
$('close-help').onclick = () => setPanel('help', 'help-button', false);
$('degrees').oninput = (event) => { settings.degrees = Number(event.target.value); $('degrees-value').textContent = `${settings.degrees}°`; save(); };
$('axis').onchange = (event) => { settings.axis = event.target.value; save(); };
$('level').onchange = (event) => { settings.level = event.target.value; save(); };
$('laps').onchange = (event) => { settings.laps = Number(event.target.value); save(); updateUI(true); };
for (const key of ['invert', 'assist', 'guide']) {
  $(key).onchange = (event) => { settings[key] = event.target.checked; race.options.assist = settings.assist; save(); };
}

const STEER_KEYS = ['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'];
const PEDAL_KEYS = ['ArrowUp', 'ArrowDown', 'KeyW', 'KeyS'];
window.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)) return;
  if (event.code === 'Space' || event.code === 'Escape' || event.code === 'KeyP') {
    if (event.code === 'Escape' && !$('help').hidden) { setPanel('help', 'help-button', false); return; }
    if (event.code === 'Space' && (event.target.tagName === 'BUTTON' || (!race.active && race.phase !== 'paused'))) return; // Espacio activa el botón enfocado
    event.preventDefault();
    if (event.repeat || (event.code === 'Space' && spaceHeld)) return;
    spaceHeld = event.code === 'Space';
    if (race.online && race.active) { banner('En online no hay pausa', { small: 'Los demás siguen corriendo', seconds: 1.4 }); return; }
    if (race.active) pause(); else resume();
    return;
  }
  if (event.code === 'KeyC' && !event.repeat) { calibrate(); return; }
  if (event.code === 'KeyM' && !event.repeat) { toggleSound(); return; }
  if (PEDAL_KEYS.includes(event.code) || STEER_KEYS.includes(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  if (event.code === 'Space') spaceHeld = false;
});
// Después de un clic el botón no retiene el foco: así Espacio sigue pausando y continuando.
document.addEventListener('click', (event) => { if (event.detail > 0) event.target.closest?.('button')?.blur(); });
window.addEventListener('blur', () => { keys.clear(); pause('La carrera se pausó al salir de la ventana.'); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { keys.clear(); pause('La carrera se pausó al cambiar de pestaña.'); }
});

// ---------- Cuadro a cuadro ----------
const pressed = (...codes) => codes.some((code) => keys.has(code));

function readSteer(dt) {
  // Con los AirPods listos manda la cabeza; si la señal falta, las flechas sirven de auxilio.
  if (settings.mode === 'head' && tracker.ready) return steeringInput(tracker.sample, tracker.center, settings);
  const wanted = Number(pressed('ArrowRight', 'KeyD')) - Number(pressed('ArrowLeft', 'KeyA'));
  const speed = wanted === 0 || wanted * keySteer < 0 ? 5.5 : 2.8; // vuelve al centro más rápido de lo que dobla
  keySteer += clamp(wanted - keySteer, -dt * speed, dt * speed);
  return keySteer;
}

/** Postura para el casco del auto en la pantalla inicial. */
function headPose(steer) {
  const { sample, center } = tracker;
  if (settings.mode === 'keys' || !sample || !center) return { roll: -steer * 20 * RAD, pitch: 0, yaw: -steer * 12 * RAD };
  return {
    roll: settings.axis === 'roll' ? -steer * settings.degrees * RAD : 0,
    pitch: clamp(angleDelta(sample.pitch, center.pitch), -0.5, 0.5),
    yaw: settings.axis === 'yaw' ? -steer * settings.degrees * RAD : clamp(angleDelta(sample.yaw, center.yaw), -0.7, 0.7),
  };
}

function nearestRival() {
  let best = null;
  for (const rival of race.rivals) {
    const ahead = gapBetween(track, race.player.s, rival.s);
    if (best && Math.abs(ahead) >= best.distance) continue;
    best = { distance: Math.abs(ahead), ahead, side: rival.d - race.player.d, v: rival.v, rpm: 0.35 + 0.65 * clamp((rival.v % 12) / 12 + 0.1, 0, 1) };
  }
  return best;
}

function dashInfo() {
  const { player } = race;
  const { delta } = race;
  return {
    gear: race.phase === 'grid' ? 'N' : player.gear, speed: Math.round(player.v * 3.6), position: race.position, lap: race.lap, laps: race.laps,
    draft: race.draft > 0.25,
    delta: delta === null ? clockText(Math.max(0, race.lapTime), 1) : `${delta < 0 ? '−' : '+'}${decimal(Math.abs(delta), 2)}`,
  };
}

function frame(now) {
  const raw = (now - lastFrame) / 1000;
  lastFrame = now;
  if (raw > 0.5 && race.phase === 'racing') pause('Se interrumpió la imagen. Continuá cuando estés listo.');
  const dt = clamp(raw, 0, 0.05);
  tracker.tick();
  // Apenas hay señal el volante responde, sin pedir nada: sirve para probar antes de largar.
  if (tracker.live && !tracker.center && !tracker.calibration) centerWheel();
  const steer = readSteer(dt);
  const hold = byHead() && !tracker.ready;
  if (race.online && online) {
    race.syncClock(now);
    race.applyRemotes(online.remotes());
  }
  race.update(dt, { steer, hold, throttle: pressed('ArrowUp', 'KeyW'), brake: pressed('ArrowDown', 'KeyS') });
  if (race.online && online && race.phase === 'racing') {
    const { player } = race;
    online.sendCar({ total: player.total, d: player.d, v: player.v, yaw: angleDelta(player.heading, track.heading[player.index]), steer: player.steer, brake: player.brake > 0.2 }, now);
  }
  handleEvents();

  const { player } = race;
  if (race.phase === 'racing' && player.gear !== lastGear) {
    if (player.gear > lastGear) audio.shift();
    lastGear = player.gear;
  }
  const count = race.phase === 'idle' && online?.state?.phase === 'countdown' && online.state.race
    ? Math.ceil((online.state.race.startsAt - online.serverNow()) / 1000) : null;
  if (count !== null && count > 0 && count !== lastTick) { lastTick = count; audio.tick(); }
  if (race.phase === 'resuming') {
    const left = Math.max(1, Math.ceil(race.resumeIn));
    if (left !== lastTick) { lastTick = left; audio.tick(); $('countdown').textContent = left; }
  }
  if (bannerTimer > 0 && (bannerTimer -= dt) <= 0) clearBanner();

  scene?.render({ info: dashInfo(), head: headPose(steer), guide: settings.guide }, dt);
  audio.update(player, { on: race.phase === 'grid' || race.phase === 'racing' || race.phase === 'finished', near: race.phase === 'grid' ? null : nearestRival() });

  $('wheel-preview').style.transform = `rotate(${(steer * 62).toFixed(1)}deg)`;
  $('gas-bar').style.transform = `scaleY(${player.throttle.toFixed(3)})`;
  $('brake-bar').style.transform = `scaleY(${player.brake.toFixed(3)})`;
  $('impact').style.opacity = race.phase === 'racing' ? Math.min(0.8, player.wall * 0.8 + race.shake * 0.25).toFixed(3) : 0;
  updateUI();
  requestAnimationFrame(frame);
}

async function load() {
  // Los carteles, los nombres sobre los autos y la pantalla del volante se dibujan en canvas:
  // necesitan las tipografías y los logos ya cargados.
  const fonts = Promise.all([
    document.fonts.load("800 98px 'Bricolage Grotesque Variable'", 'AIR PRIX ÓÍ 0123'),
    document.fonts.load("700 56px 'DM Sans Variable'", 'Vega Ñ 0123'),
  ]).catch(() => {});
  await Promise.race([Promise.all([fonts, loadLogos()]), new Promise((resolve) => setTimeout(resolve, 2500))]);
  try { scene = createScene($('view'), race); }
  catch (error) {
    console.error(error);
    $('view').innerHTML = '<div class="render-error">No se pudo iniciar WebGL. Abrí el juego en un navegador con aceleración gráfica.</div>';
  }
  loading = false;
  lastFrame = performance.now();
  updateUI(true);
}

syncSettings();
updateUI(true);
if (LOCAL) connectTracker(tracker);
else $('footer-note').textContent = 'SIN CÁMARA · SALAS ONLINE';
requestAnimationFrame(frame);
load().then(() => { if (roomFromUrl()) enterOnline(roomFromUrl()); });

if (import.meta.env.DEV) window.__airprix = { race, tracker, track, get online() { return online; } }; // solo en desarrollo, para pruebas automáticas
