// Entorno del circuito: tribunas, boxes, árboles, Planetario, lago y ciudad. Todo estático e instanciado.
import * as THREE from 'three';
import { Shape, canvasTexture, seeded } from './shapes.js';
import { FONT, PALETTE } from './world.js';
import { drawLogo } from './brands.js';
import { frameAt } from './track.js';

const up = new THREE.Vector3(0, 1, 0);

/** Ubica algo al costado de la pista: x local sigue la pista, z local se aleja de ella. */
function trackside(track, s, side, offset) {
  const at = frameAt(track, s);
  const outward = new THREE.Vector3(at.nx * side, 0, at.nz * side);
  const along = new THREE.Vector3().crossVectors(up, outward);
  const matrix = new THREE.Matrix4().makeBasis(along, up, outward);
  matrix.setPosition(at.x + at.nx * side * offset, 0, at.z + at.nz * side * offset);
  return matrix;
}

const ROWS = 11;
const RISE = 0.62;
const DEPTH = 0.95;

function standGeometry(length) {
  const profile = new THREE.Shape();
  profile.moveTo(0, 0);
  profile.lineTo(0, 1.5);
  for (let r = 0; r < ROWS; r++) {
    profile.lineTo((r + 1) * DEPTH, 1.5 + r * RISE);
    profile.lineTo((r + 1) * DEPTH, 1.5 + (r + 1) * RISE);
  }
  profile.lineTo(ROWS * DEPTH + 0.5, 1.5 + ROWS * RISE);
  profile.lineTo(ROWS * DEPTH + 0.5, 0);
  const steps = new THREE.ExtrudeGeometry(profile, { depth: length, bevelEnabled: false });
  steps.rotateY(-Math.PI / 2); // el perfil pasa a (z, y) y el largo queda sobre x
  steps.translate(length / 2, 0, 0);
  const top = 1.5 + ROWS * RISE;
  const back = ROWS * DEPTH;
  const shape = new Shape();
  shape.add(steps, (x, y, z) => (z < 0.05 ? PALETTE.violet : '#d9cdd6'), { crease: 0.3 });
  shape.box(length + 1.6, 0.22, back + 3.4, PALETTE.cream, { at: [0, top + 3.5, back / 2 - 0.3], turn: [0.09, 0, 0] });
  shape.box(length + 1.7, 0.6, 0.16, PALETTE.yellow, { at: [0, top + 3.95, -1.9] });
  for (let x = -length / 2 + 1; x <= length / 2 - 1; x += 9) {
    shape.bar([x, top - 0.4, back + 0.2], [x, top + 3.4, back - 0.4], 0.11, PALETTE.ink);
    shape.bar([x, top + 2.2, back], [x, top + 3.6, 1.4], 0.06, PALETTE.ink);
  }
  return shape.geometry();
}

function crowdGeometry() {
  return new Shape()
    .box(0.44, 0.62, 0.3, '#ffffff', { at: [0, 0.31, 0] })
    .sphere(0.15, 0, '#f0c7a4', { at: [0, 0.78, 0] })
    .geometry();
}

const CROWD = [PALETTE.yellow, PALETTE.yellow, '#ffffff', '#ffffff', PALETTE.violet, '#8fc6ee', PALETTE.coral, '#f2e2cf', '#3b3560', '#f6a6c1'];

function createStands(track) {
  const random = seeded(11);
  const group = new THREE.Group();
  const spots = [ // [s, lado, separación del muro, largo]
    [-70, -1, 4.5, 96], [60, -1, 4.5, 120], [196, -1, 4.5, 96],
    [372, -1, 8, 44], [1142, -1, 8, 56], [1872, 1, 8, 44], [2296, -1, 6, 84],
  ];
  const seats = [];
  const base = new THREE.Matrix4();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  for (const [s, side, gap, length] of spots) {
    const index = frameAt(track, s).index;
    const wall = (side < 0 ? track.wallL : track.wallR)[index];
    const matrix = trackside(track, s, side, wall + gap);
    const stand = new THREE.Mesh(standGeometry(length), material);
    stand.applyMatrix4(matrix);
    stand.castShadow = stand.receiveShadow = true;
    group.add(stand);
    for (let r = 0; r < ROWS; r++) {
      for (let x = -length / 2 + 0.5; x < length / 2 - 0.3; x += 0.72) {
        if (random() < 0.16) continue;
        base.makeRotationY(Math.PI + (random() - 0.5) * 0.7);
        base.setPosition(x + random() * 0.16, 1.5 + r * RISE - (random() > 0.7 ? 0 : 0.16), (r + 0.55) * DEPTH);
        seats.push(matrix.clone().multiply(base));
      }
    }
  }
  const crowd = new THREE.InstancedMesh(crowdGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), seats.length);
  const tone = new THREE.Color();
  seats.forEach((matrix, i) => {
    crowd.setMatrixAt(i, matrix);
    crowd.setColorAt(i, tone.set(CROWD[Math.floor(random() * CROWD.length)]));
  });
  crowd.receiveShadow = true;
  crowd.layers.set(1); // no hace falta en los espejos
  group.add(crowd);
  return { group, spots };
}

function createPits(track) {
  const shape = new Shape();
  const teams = [PALETTE.coral, PALETTE.teal, '#2f6fe0', '#f08a24', PALETTE.cream, '#e3609b', '#3b3f4d', PALETTE.yellow];
  const bays = 26;
  const width = 8;
  const length = bays * width;
  shape.box(length, 7.2, 9, '#efe4da', { at: [0, 3.6, 4.9] });
  shape.box(length + 1, 0.35, 11.6, PALETTE.cream, { at: [0, 7.35, 4] });
  shape.box(length, 1.5, 0.1, '#6c86b5', { at: [0, 5.6, 0.36] });
  shape.box(length, 0.9, 0.08, PALETTE.violet, { at: [0, 7.9, -1.6] });
  for (let i = 0; i < bays; i++) {
    const x = -length / 2 + (i + 0.5) * width;
    shape.box(width - 1.1, 3.1, 0.14, '#2c2738', { at: [x, 1.55, 0.36] });
    shape.box(width - 1.1, 0.75, 0.2, teams[Math.floor(i / 2) % teams.length], { at: [x, 3.6, 0.34] });
    shape.box(0.16, 2.2, 0.14, '#efe4da', { at: [x + width / 2, 5.6, 0.32] });
  }
  const group = new THREE.Group();
  const pits = shape.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
  const matrix = trackside(track, 10, 1, 24);
  pits.applyMatrix4(matrix);
  pits.castShadow = pits.receiveShadow = true;
  const lane = new THREE.Mesh(new THREE.PlaneGeometry(length + 60, 11), new THREE.MeshStandardMaterial({ color: '#77718a', roughness: 0.9 }));
  lane.rotation.x = -Math.PI / 2;
  lane.position.set(18.6, -0.02, -10);
  lane.rotation.z = Math.PI / 2;
  lane.receiveShadow = true;
  group.add(pits, lane);
  return group;
}

/** Pórtico de largada con las cinco luces. Devuelve cómo encenderlas. */
function createGantry(track) {
  const group = new THREE.Group();
  const half = track.wallR[2] + 0.8;
  const shape = new Shape();
  for (const side of [-1, 1]) {
    shape.box(0.9, 8.4, 0.9, PALETTE.ink, { at: [side * half, 4.2, 0] });
    shape.box(1.5, 0.5, 1.5, PALETTE.yellow, { at: [side * half, 0.25, 0] });
  }
  shape.box(half * 2 + 1, 1.9, 0.8, PALETTE.ink, { at: [0, 7.5, 0] });
  for (let i = 0; i < 5; i++) shape.box(0.95, 1.75, 0.4, '#15121f', { at: [(i - 2) * 1.35, 5.7, 0.2] });
  const frame = shape.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
  frame.castShadow = true;
  group.add(frame);
  const span = half * 2 - 1;
  const banner = canvasTexture(2048, 160, (ctx, w, h) => {
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(0, 0, w, h);
    // Space auspicia el Gran Premio: su logo va en las dos puntas. El cartel es más alargado que el
    // canvas, así que el logo se dibuja más angosto para que conserve su forma.
    const stretch = (w / span) / (h / 1.6);
    const margin = 56;
    const left = margin * 2 + drawLogo(ctx, 'spaceWhite', margin, h / 2, 92, { stretch, align: 'left', font: FONT });
    const right = w - margin * 2 - drawLogo(ctx, 'spaceWhite', w - margin, h / 2, 92, { stretch, align: 'right', font: FONT });
    const title = 'AIR PRIX  ·  GRAN PREMIO DE BUENOS AIRES';
    ctx.font = `800 112px ${FONT}`;
    const size = Math.min(112, Math.floor((112 * (right - left)) / ctx.measureText(title).width));
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.fillStyle = PALETTE.yellow;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, (left + right) / 2, h / 2 + size * 0.054, right - left);
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(span, 1.6), new THREE.MeshStandardMaterial({ map: banner, roughness: 0.6 }));
  sign.position.set(0, 7.5, 0.42);
  group.add(sign);
  const lamps = [];
  for (let i = 0; i < 5; i++) {
    const material = new THREE.MeshBasicMaterial({ color: '#3a1418' });
    for (const y of [5.28, 6.0]) {
      const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.29, 20), material);
      lamp.position.set((i - 2) * 1.35, y, 0.42);
      group.add(lamp);
    }
    lamps.push(material);
  }
  const at = frameAt(track, 7);
  group.position.set(at.x, 0, at.z);
  group.rotation.y = at.heading;
  let shown = -1;
  return {
    group,
    setLights(count) {
      if (count === shown) return;
      shown = count;
      lamps.forEach((lamp, i) => lamp.color.set(i < count ? '#ff2b1f' : '#3a1418'));
    },
  };
}

/** Arcos inflables que cruzan la pista. */
function createArches(track) {
  const group = new THREE.Group();
  for (const [s, a, b] of [[905, PALETTE.yellow, PALETTE.ink], [1690, PALETTE.coral, PALETTE.cream], [2330, PALETTE.violet, PALETTE.cream]]) {
    const at = frameAt(track, s);
    const radius = Math.max(track.wallL[at.index], track.wallR[at.index]) + 1.6;
    const shape = new Shape();
    const ring = new THREE.TorusGeometry(radius, 1.05, 10, 34, Math.PI);
    shape.add(ring, (x, y) => (Math.floor((Math.atan2(y, x) / Math.PI) * 17) % 2 ? a : b), { crease: 0.9, scale: [1, 0.62, 1], local: true });
    const arch = shape.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
    arch.position.set(at.x, -0.3, at.z);
    arch.rotation.y = at.heading;
    arch.castShadow = true;
    group.add(arch);
  }
  return group;
}

/** Carteles de 150, 100 y 50 metros antes de cada frenada importante. */
function createBrakeBoards(track) {
  const group = new THREE.Group();
  const faces = Object.fromEntries([150, 100, 50].map((n) => [n, new THREE.MeshStandardMaterial({
    roughness: 0.7, map: canvasTexture(256, 160, (ctx, w, h) => {
      ctx.fillStyle = PALETTE.cream;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = PALETTE.coral;
      ctx.fillRect(0, h - 22, w, 22);
      ctx.fillStyle = PALETTE.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 112px ${FONT}`;
      ctx.fillText(String(n), w / 2, h / 2 - 2);
    }),
  })]));
  const board = new THREE.PlaneGeometry(1.9, 1.2);
  const post = new THREE.BoxGeometry(1.5, 1, 0.08);
  const dark = new THREE.MeshStandardMaterial({ color: PALETTE.ink });
  for (let i = 0; i < track.count; i++) {
    // Entrada de curva: la curvatura recién supera el umbral y venimos mucho más rápido.
    const bend = track.curvature[i];
    const before = track.curvature[(i + track.count - 1) % track.count];
    if (Math.abs(bend) < 0.01 || Math.abs(before) >= 0.01) continue;
    const back = (meters) => (i - Math.round(meters / track.spacing) + track.count) % track.count;
    if (track.pace[back(120)] - Math.min(...Array.from({ length: 20 }, (_, k) => track.pace[(i + k) % track.count])) < 16) continue;
    const side = -Math.sign(bend);
    for (const meters of [150, 100, 50]) {
      const k = back(meters);
      const wall = (side < 0 ? track.wallL : track.wallR)[k];
      const d = side * (wall - 1.3);
      const sign = new THREE.Group();
      const face = new THREE.Mesh(board, faces[meters]);
      face.position.y = 1.5;
      const legs = new THREE.Mesh(post, dark);
      legs.position.set(0, 0.45, -0.06);
      sign.add(face, legs);
      sign.position.set(track.x[k] + track.nx[k] * d, 0, track.z[k] + track.nz[k] * d);
      sign.rotation.y = track.heading[k];
      group.add(sign);
    }
  }
  return group;
}

function treeGeometry(kind, random) {
  const shape = new Shape();
  const jacaranda = kind === 'jacaranda';
  const tones = jacaranda ? ['#8d74da', '#a08be8', '#7a62cc', '#b4a1f3'] : ['#6f9140', '#83a64c', '#5f8339', '#97b659'];
  shape.cylinder(0.16, 0.3, 3.2, 6, '#5b473f', { at: [0, 1.6, 0] });
  shape.bar([0, 2.6, 0], [1.3, 4.6, 0.4], 0.12, '#5b473f', { sides: 5 });
  shape.bar([0, 2.4, 0], [-1.2, 4.5, -0.5], 0.12, '#5b473f', { sides: 5 });
  const blobs = jacaranda ? 6 : 5;
  for (let i = 0; i < blobs; i++) {
    const angle = (i / blobs) * Math.PI * 2 + random() * 0.6;
    const reach = i === 0 ? 0 : 1.5 + random() * 0.7;
    const size = 1.35 + random() * 0.55;
    shape.sphere(size, 1, tones[i % tones.length], {
      at: [Math.cos(angle) * reach, (i === 0 ? 5.7 : 4.9) + random() * 0.6, Math.sin(angle) * reach], scale: [1.18, jacaranda ? 0.72 : 0.9, 1.18], turn: [0, random() * 3, 0], crease: null,
    });
  }
  const geometry = shape.geometry();
  geometry.deleteAttribute('normal');
  geometry.computeVertexNormals(); // facetado parejo
  return geometry;
}

function distanceToTrack(track, x, z) {
  let best = Infinity;
  let index = 0;
  for (let i = 0; i < track.count; i += 3) {
    const distance = Math.hypot(track.x[i] - x, track.z[i] - z);
    if (distance < best) { best = distance; index = i; }
  }
  return { distance: best, index };
}

const LAKE = { x: 168, z: -70, rx: 74, rz: 118 };
const PLANETARIUM = { x: 470, z: -40 };

function createTrees(track, stands) {
  const random = seeded(42);
  const spots = [];
  const clear = (x, z) => {
    const near = distanceToTrack(track, x, z);
    if (near.distance < Math.max(track.wallL[near.index], track.wallR[near.index]) + 5.5) return false;
    if (((x - LAKE.x) / (LAKE.rx + 5)) ** 2 + ((z - LAKE.z) / (LAKE.rz + 5)) ** 2 < 1) return false;
    if (Math.hypot(x - PLANETARIUM.x, z - PLANETARIUM.z) < 34) return false;
    if (x > 10 && x < 42 && z > -130 && z < 120) return false; // boxes
    return stands.every(({ x: sx, z: sz, r }) => Math.hypot(x - sx, z - sz) > r);
  };
  // Hileras que acompañan la pista y, más atrás, arboleda suelta.
  for (let s = 0; s < track.length; s += 15) {
    for (const side of [-1, 1]) {
      const at = frameAt(track, s + random() * 7);
      const wall = (side < 0 ? track.wallL : track.wallR)[at.index];
      for (const depth of [7 + random() * 3, 17 + random() * 9, 34 + random() * 26]) {
        if (random() < 0.24) continue;
        const d = side * (wall + depth);
        const x = at.x + at.nx * d;
        const z = at.z + at.nz * d;
        if (clear(x, z)) spots.push({ x, z, depth });
      }
    }
  }
  const group = new THREE.Group();
  const kinds = ['jacaranda', 'jacaranda', 'jacaranda', 'tipa'].map((kind) => ({ geometry: treeGeometry(kind, random), list: [] }));
  for (const spot of spots) {
    const roll = random();
    kinds[roll < 0.26 ? 0 : roll < 0.52 ? 1 : roll < 0.76 ? 2 : 3].list.push({ ...spot, scale: 0.95 + random() * 0.75, turn: random() * Math.PI * 2 });
  }
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const matrix = new THREE.Matrix4();
  const petals = [];
  const shade = [];
  kinds.forEach(({ geometry, list }, kind) => {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    const tone = new THREE.Color();
    list.forEach(({ x, z, scale, turn, depth }, i) => {
      matrix.makeRotationY(turn).scale(new THREE.Vector3(scale, scale * (0.92 + ((i * 7) % 5) * 0.05), scale)).setPosition(x, -0.1, z);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tone.setHSL(0, 0, 0.88 + ((i * 13) % 9) * 0.02));
      if (kind < 3 && depth < 30) petals.push({ x, z, scale });
      shade.push({ x, z, h: 5 * scale, r: 2.7 * scale });
    });
    mesh.castShadow = true;
    group.add(mesh);
  });
  // Alfombra de flores caídas
  const carpet = new THREE.InstancedMesh(
    new THREE.CircleGeometry(3.1, 14).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: '#b3a0f0', transparent: true, opacity: 0.55, roughness: 1, depthWrite: false }), petals.length,
  );
  petals.forEach(({ x, z, scale }, i) => carpet.setMatrixAt(i, matrix.makeScale(scale, 1, scale * 0.8).setPosition(x, -0.02, z)));
  carpet.receiveShadow = true;
  group.add(carpet);
  return { group, shade };
}

function createLandmarks() {
  const group = new THREE.Group();
  const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshStandardMaterial({ color: '#86a9dc', roughness: 0.12, metalness: 0.25 }));
  lake.rotation.x = -Math.PI / 2;
  lake.scale.set(LAKE.rx, LAKE.rz, 1);
  lake.position.set(LAKE.x, -0.05, LAKE.z);
  const shore = new THREE.Mesh(new THREE.RingGeometry(1, 1.035, 48), new THREE.MeshStandardMaterial({ color: '#dccfb2', roughness: 1 }));
  shore.rotation.x = -Math.PI / 2;
  shore.scale.copy(lake.scale);
  shore.position.set(LAKE.x, -0.045, LAKE.z);
  group.add(lake, shore);

  // Planetario: cúpula apoyada en tres patas con un anillo alrededor.
  const dome = new Shape();
  dome.add(new THREE.SphereGeometry(12, 28, 16), (x, y) => (y > 13.2 ? '#efe7ee' : y > 11 ? '#8e86a8' : '#d8ced9'), { at: [0, 12.5, 0], scale: [1, 0.82, 1] });
  dome.add(new THREE.TorusGeometry(13.4, 1.15, 8, 40), PALETTE.cream, { at: [0, 11.6, 0], turn: [Math.PI / 2, 0, 0], scale: [1, 1, 0.8] });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    dome.bar([Math.cos(a) * 12.5, 0, Math.sin(a) * 12.5], [Math.cos(a) * 7, 9, Math.sin(a) * 7], 1.1, '#cfc4d2', { flat: 1.8 });
  }
  dome.cylinder(2.4, 3, 6, 12, '#b9adc2', { at: [0, 3, 0] });
  const planetarium = dome.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
  planetarium.position.set(PLANETARIUM.x, 0, PLANETARIUM.z);
  planetarium.castShadow = true;
  group.add(planetarium);

  const obelisk = new Shape();
  obelisk.cylinder(5.4, 8.6, 104, 4, '#fff6ea', { at: [0, 52, 0], turn: [0, Math.PI / 4, 0], crease: 0.2 });
  obelisk.cylinder(0, 5.4, 10, 4, '#fff6ea', { at: [0, 109, 0], turn: [0, Math.PI / 4, 0], crease: 0.2 });
  obelisk.box(2, 3, 13.4, PALETTE.ink, { at: [0, 97, 0] });
  const tower = obelisk.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  tower.position.set(-14, 0, -820);
  group.add(tower);
  return group;
}

function createCity() {
  const random = seeded(77);
  const group = new THREE.Group();
  const facade = canvasTexture(128, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 6; x++) {
        ctx.fillStyle = random() > 0.86 ? '#ffe3a6' : random() > 0.5 ? '#8c86ac' : '#a39dbf';
        ctx.fillRect(x * (w / 6) + 5, y * 16 + 4, w / 6 - 9, 8);
      }
    }
  }, { repeat: true, anisotropy: 4 });
  const roof = new THREE.MeshStandardMaterial({ color: '#e3d7de', roughness: 0.95 });
  const matrix = new THREE.Matrix4();
  const tone = new THREE.Color();
  const tones = ['#fbeee0', '#f1dfd3', '#e9d8de', '#fff7ec', '#dfd3e6', '#f7d9c4'];
  for (const [w, h, count, near, far] of [[26, 34, 130, 520, 900], [24, 62, 110, 600, 1050], [22, 96, 50, 700, 1150]]) {
    const map = facade.clone();
    map.repeat.set(w / 13, h / 48);
    const walls = new THREE.MeshStandardMaterial({ map, roughness: 0.9 });
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(w, h, w * 0.8).translate(0, h / 2, 0), [walls, walls, roof, roof, walls, walls], count);
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const radius = near + random() * (far - near);
      const x = 320 + Math.cos(angle) * radius;
      let z = -100 + Math.sin(angle) * radius;
      if (Math.abs(x + 14) < 46 && z < -500) z -= 400; // deja libre la vista al Obelisco
      const scale = 0.85 + random() * 0.4;
      matrix.makeRotationY(Math.round(random() * 4) * (Math.PI / 2) + 0.12).scale(new THREE.Vector3(1, scale, 1)).setPosition(x, -0.2, z);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tone.set(tones[Math.floor(random() * tones.length)]));
    }
    group.add(mesh);
  }
  return group;
}

function createClouds() {
  const random = seeded(9);
  const shape = new Shape();
  for (let i = 0; i < 17; i++) {
    const angle = (i / 17) * Math.PI * 2 + random() * 0.3;
    const radius = 900 + random() * 420;
    const x = 320 + Math.cos(angle) * radius;
    const z = -100 + Math.sin(angle) * radius;
    const y = 190 + random() * 190;
    for (let j = 0; j < 5; j++) {
      const size = 34 + random() * 34;
      shape.sphere(size, 2, '#ffffff', { at: [x + (j - 2) * 44 * Math.sin(angle), y + random() * 16 - Math.abs(j - 2) * 7, z - (j - 2) * 44 * Math.cos(angle)], scale: [1.25, 0.56, 1.25], crease: null });
    }
  }
  const geometry = shape.geometry();
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#fff4ee', emissive: '#e9b8b4', emissiveIntensity: 0.28, roughness: 1, flatShading: true, fog: false }));
}

/** El avioncito de Air Pilot pasea por el cielo. */
function createVisitor() {
  const shape = new Shape();
  shape.sphere(1, 2, '#ed693d', { scale: [0.32, 0.34, 1.25] });
  shape.sphere(0.3, 1, '#fff8dc', { at: [0, 0, -1.03], scale: [1, 1, 0.8] });
  shape.box(3.9, 0.08, 0.62, '#fff8dc', { at: [0, -0.04, -0.2] });
  shape.box(1.5, 0.06, 0.36, '#fff8dc', { at: [0, 0.1, 1] });
  shape.box(0.07, 0.62, 0.42, '#ed693d', { at: [0, 0.4, 1] });
  const plane = shape.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
  plane.scale.setScalar(5);
  return plane;
}

export function createScenery(track) {
  const group = new THREE.Group();
  const stands = createStands(track);
  const blocked = stands.spots.map(([s, side, gap, length]) => {
    const at = frameAt(track, s);
    const d = side * ((side < 0 ? track.wallL : track.wallR)[at.index] + gap + 6);
    return { x: at.x + at.nx * d, z: at.z + at.nz * d, r: length / 2 + 7 };
  });
  const trees = createTrees(track, blocked);
  const gantry = createGantry(track);
  const visitor = createVisitor();
  group.add(stands.group, createPits(track), gantry.group, createArches(track), createBrakeBoards(track), trees.group, createLandmarks(), createCity(), createClouds(), visitor);
  return {
    group, shade: trees.shade, setLights: gantry.setLights,
    update(clock) {
      const a = clock * 0.11;
      visitor.position.set(250 + Math.cos(a) * 330, 92 + Math.sin(clock * 0.5) * 5, -120 + Math.sin(a) * 330);
      visitor.rotation.set(0, -a + Math.PI, -0.35, 'YXZ');
    },
  };
}
