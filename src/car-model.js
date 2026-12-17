// Auto visto desde afuera. Frente hacia -z, piso en y = 0, origen entre los dos ejes. Medidas en metros.
import * as THREE from 'three';
import { Shape } from './shapes.js';

const CARBON = '#24222e';
const TYRE = '#1d1c24';
export const AXLE = { front: -1.8, rear: 1.75 };

export function createTyre(radius, width, band, sides = 28) {
  const half = width / 2;
  // Perfil de la goma girado alrededor del eje. Los anillos coinciden con los cortes de color.
  const side = [[0.02, 0.5], [0.5, 0.56], [0.58, 0.93], [0.71, 0.98], [0.82, 1], [0.91, 0.95], [0.97, 0.8], [1, 0.58]];
  const profile = [...side, ...side.map(([r, y]) => [r, -y]).reverse()].map(([r, y]) => new THREE.Vector2(r * radius, y * half));
  const shape = new Shape();
  shape.add(new THREE.LatheGeometry(profile, sides).toNonIndexed(), (x, y, z) => {
    const r = Math.hypot(x, z) / radius;
    if (r < 0.56) return '#3a3846';
    return r > 0.7 && r < 0.83 ? band : TYRE;
  }, { crease: 0.6 });
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2;
    for (const face of [-1, 1]) {
      shape.box(radius * 0.46, half * 0.1, 0.05, '#a5a2b4', { at: [Math.cos(angle) * radius * 0.27, face * half * 0.6, -Math.sin(angle) * radius * 0.27], turn: [0, angle, 0] });
    }
  }
  const geometry = shape.geometry();
  geometry.rotateZ(Math.PI / 2); // eje de giro sobre x
  return geometry;
}

const helmetGeometry = new THREE.SphereGeometry(0.155, 20, 14);

function addHelmet(shape, helmet, accent, at) {
  shape.add(helmetGeometry, (x, y, z) => {
    // Los límites coinciden con filas y gajos de la esfera para que los cortes salgan rectos.
    if (y > 0.0673) return accent;
    const turn = (Math.atan2(z, -x) / (Math.PI * 2) + 1) % 1;
    return y > -0.0344 && turn > 0.55 && turn < 0.95 ? '#1b1926' : helmet;
  }, { at, scale: [0.92, 1, 1.08], crease: 1, local: true });
}

export function carBodyGeometry({ base, accent, helmet = '#ffffff', driver = true }) {
  const shape = new Shape();
  const top = (strip) => strip >= 2 && strip <= 4;
  shape.loft([
    { z: -2.78, w: 0.09, y0: 0.2, y1: 0.3, n: 3 },
    { z: -2.62, w: 0.14, y0: 0.19, y1: 0.35, n: 3.4 },
    { z: -2.42, w: 0.155, y0: 0.2, y1: 0.4, n: 4 },
    { z: -1.9, w: 0.19, y0: 0.21, y1: 0.52, n: 5 },
    { z: -1.3, w: 0.25, y0: 0.18, y1: 0.65, n: 5 },
    { z: -0.8, w: 0.31, y0: 0.14, y1: 0.725, n: 5 },
    { z: -0.35, w: 0.38, y0: 0.1, y1: 0.75, n: 5 },
    { z: 0.55, w: 0.4, y0: 0.1, y1: 0.78, n: 5 },
  ], (segment, strip) => (segment < 2 ? accent : strip === 3 && segment < 5 ? '#fffaf0' : strip > 7 ? CARBON : base), { crease: 0.5 });
  // Cockpit, apoyacabezas y casco
  shape.loft([
    { z: -0.58, w: 0.2, y0: 0.66, y1: 0.765, n: 2.6 }, { z: -0.3, w: 0.27, y0: 0.66, y1: 0.785, n: 2.6 }, { z: 0.42, w: 0.27, y0: 0.66, y1: 0.8, n: 2.6 },
  ], CARBON);
  if (driver) addHelmet(shape, helmet, accent, [0, 0.86, 0.06]);
  // Toma de aire, cubremotor y aleta
  shape.loft([
    { z: 0.42, w: 0.13, y0: 0.7, y1: 1.02, n: 2.8 },
    { z: 0.6, w: 0.19, y0: 0.5, y1: 1.04, n: 3 },
    { z: 1.2, w: 0.19, y0: 0.3, y1: 0.9, n: 3 },
    { z: 1.75, w: 0.13, y0: 0.26, y1: 0.7, n: 3 },
    { z: 2.45, w: 0.06, y0: 0.3, y1: 0.5, n: 3 },
  ], (segment) => (segment >= 5 ? '#15131b' : segment === 3 ? accent : base), { crease: 0.5 });
  shape.box(0.02, 0.2, 0.75, accent, { at: [0, 0.82, 1.62], turn: [0.28, 0, 0] });
  for (const side of [-1, 1]) {
    // Pontones, con la boca de aire oscura
    shape.loft([
      { z: -0.3, x: side * 0.6, w: 0.19, y0: 0.28, y1: 0.63, n: 4 },
      { z: -0.06, x: side * 0.62, w: 0.25, y0: 0.2, y1: 0.67, n: 4.5 },
      { z: 0.6, x: side * 0.6, w: 0.26, y0: 0.12, y1: 0.62, n: 4.5 },
      { z: 1.3, x: side * 0.46, w: 0.2, y0: 0.1, y1: 0.46, n: 4 },
      { z: 1.85, x: side * 0.3, w: 0.1, y0: 0.1, y1: 0.3, n: 3 },
    ], (segment, strip) => (segment === 4 ? '#15131b' : top(strip) ? accent : strip > 8 ? CARBON : base), { crease: 0.5 });
    // Espejos
    shape.box(0.2, 0.08, 0.07, accent, { at: [side * 0.62, 0.88, -0.62] });
    shape.bar([side * 0.36, 0.74, -0.5], [side * 0.58, 0.86, -0.6], 0.012, CARBON);
  }
  // Piso
  shape.loft([
    { z: -1.0, w: 0.34, y0: 0.05, y1: 0.09, n: 8 }, { z: -0.5, w: 0.74, y0: 0.05, y1: 0.09, n: 8 },
    { z: 1.25, w: 0.74, y0: 0.05, y1: 0.09, n: 8 }, { z: 2.15, w: 0.48, y0: 0.07, y1: 0.2, n: 8 },
  ], CARBON);
  // Alerón delantero
  [[-2.6, 0.1, 0.34, CARBON, 0.05], [-2.42, 0.17, 0.26, base, 0.24], [-2.26, 0.25, 0.2, accent, 0.4]].forEach(([z, y, chord, paint, pitch]) => {
    shape.box(1.84, 0.022, chord, paint, { at: [0, y, z], turn: [-pitch, 0, 0] });
  });
  for (const side of [-1, 1]) {
    shape.box(0.025, 0.26, 0.62, accent, { at: [side * 0.93, 0.2, -2.46] });
    shape.box(0.025, 0.62, 0.52, accent, { at: [side * 0.49, 0.68, 2.42] });
  }
  // Alerón trasero
  shape.box(0.96, 0.03, 0.34, base, { at: [0, 0.9, 2.36], turn: [-0.18, 0, 0] });
  shape.box(0.96, 0.025, 0.2, base, { at: [0, 0.975, 2.57], turn: [-0.6, 0, 0] });
  shape.box(0.9, 0.025, 0.2, CARBON, { at: [0, 0.48, 2.4], turn: [-0.25, 0, 0] });
  shape.bar([0, 0.4, 2.2], [0, 0.88, 2.38], 0.025, CARBON, { flat: 2 });
  // Halo
  shape.bar([0, 0.72, -0.78], [0, 0.995, -0.52], 0.024, CARBON);
  const hoop = new THREE.CatmullRomCurve3([
    [-0.33, 0.83, 0.5], [-0.34, 0.96, 0.2], [-0.27, 1.0, -0.25], [0, 1.0, -0.53], [0.27, 1.0, -0.25], [0.34, 0.96, 0.2], [0.33, 0.83, 0.5],
  ].map((p) => new THREE.Vector3(...p)));
  shape.add(new THREE.TubeGeometry(hoop, 26, 0.028, 7), CARBON, { crease: 1 });
  // Suspensión
  for (const side of [-1, 1]) {
    for (const [z, y] of [[-1.98, 0.48], [-1.62, 0.52], [-1.95, 0.24], [-1.6, 0.24]]) {
      shape.bar([side * 0.18, y, z], [side * 0.68, y * 0.72 + 0.08, AXLE.front], 0.016, CARBON, { flat: 2.2, sides: 6 });
    }
    for (const [z, y] of [[1.5, 0.42], [1.95, 0.42], [1.6, 0.22]]) {
      shape.bar([side * 0.12, y, z], [side * 0.62, 0.34, AXLE.rear], 0.018, CARBON, { flat: 2, sides: 6 });
    }
  }
  return shape.geometry();
}

const tyreCache = new Map();
function tyreGeometry(radius, width, band, sides) {
  const key = `${radius}|${width}|${band}|${sides}`;
  if (!tyreCache.has(key)) tyreCache.set(key, createTyre(radius, width, band, sides));
  return tyreCache.get(key);
}

/** Auto completo, con ruedas que giran y doblan. */
/** Con `puppet` el casco queda suelto para poder moverlo con la cabeza del jugador. */
export function createCarModel({ base, accent, helmet, band = '#f4efe6', finish, puppet = false }) {
  const group = new THREE.Group();
  const paint = finish ?? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.12 });
  const rubber = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  const body = new THREE.Mesh(carBodyGeometry({ base, accent, helmet, driver: !puppet }), paint);
  group.add(body);
  let head = null;
  if (puppet) {
    const shape = new Shape();
    addHelmet(shape, helmet, accent, [0, 0.13, 0]);
    head = shape.mesh(paint);
    head.position.set(0, 0.74, 0.06);
    body.add(head);
  }
  const wheels = [[-0.79, AXLE.front, 0.3], [0.79, AXLE.front, 0.3], [-0.76, AXLE.rear, 0.38], [0.76, AXLE.rear, 0.38]].map(([x, z, width]) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.355, z);
    const tyre = new THREE.Mesh(tyreGeometry(0.355, width, band, 26), rubber);
    pivot.add(tyre);
    group.add(pivot);
    return { pivot, tyre };
  });
  // Luz trasera: late al frenar y avisa a quien viene atrás.
  const light = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.03), new THREE.MeshBasicMaterial({ color: '#ff2a1c' }));
  light.position.set(0, 0.42, 2.5);
  group.add(light);
  group.traverse((node) => { if (node.isMesh) node.castShadow = true; });
  light.castShadow = false;
  let spin = 0;
  return {
    group, body, light, head,
    update({ v = 0, steer = 0, braking = false, lean = 0 }, dt, clock) {
      spin = (spin + (v / 0.355) * dt) % (Math.PI * 2);
      wheels.forEach(({ pivot, tyre }, i) => {
        tyre.rotation.x = -spin;
        if (i < 2) pivot.rotation.y = -steer * 0.32;
      });
      body.rotation.z = lean;
      light.visible = braking ? Math.sin(clock * 34) > -0.3 : Math.sin(clock * 7) > 0.2;
    },
  };
}
