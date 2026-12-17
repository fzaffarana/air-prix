// Vista desde adentro: el auto del jugador tal como lo ve quien maneja.
// Es una escena aparte, dibujada encima del circuito, con su propia sombra de alta resolución.
// Frente hacia -z, piso en y = 0, ojos en EYE. Medidas en metros.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Shape, canvasTexture, seeded } from './shapes.js';
import { AXLE, createTyre } from './car-model.js';
import { FONT, PALETTE, SUN } from './world.js';

export const EYE = new THREE.Vector3(0, 1.03, 0.12);
const CARBON = '#2b2833';
const BLACK = '#17151d';
const SUIT = '#5b4a9e';
const GLOVE = '#fff6e6';
const WHEEL_AT = new THREE.Vector3(0, 0.765, -0.44);
const WHEEL_TILT = -0.4;
const WHEEL_TURN = 1.08; // giro visible a fondo: unos 62°, para que los brazos no tapen la pista

function chassis() {
  const shape = new Shape();
  // Trompa: se ve en fuga, con la franja central y la punta violeta.
  shape.loft([
    { z: -2.78, w: 0.09, y0: 0.2, y1: 0.31, n: 3 },
    { z: -2.6, w: 0.14, y0: 0.19, y1: 0.37, n: 3.4 },
    { z: -2.3, w: 0.16, y0: 0.2, y1: 0.44, n: 4 },
    { z: -1.9, w: 0.19, y0: 0.21, y1: 0.54, n: 4.6 },
    { z: -1.3, w: 0.25, y0: 0.18, y1: 0.67, n: 4.6 },
    { z: -0.86, w: 0.31, y0: 0.14, y1: 0.745, n: 4.6 },
    { z: -0.64, w: 0.35, y0: 0.14, y1: 0.765, n: 4.6 },
  ], (segment, strip) => (segment < 2 ? SUIT : strip === 3 ? GLOVE : strip > 7 ? CARBON : PALETTE.yellow), { crease: 0.45 });
  // Laterales del habitáculo
  for (const side of [-1, 1]) {
    shape.loft([
      { z: -0.7, x: side * 0.33, w: 0.05, y0: 0.2, y1: 0.765, n: 3 },
      { z: -0.4, x: side * 0.37, w: 0.07, y0: 0.2, y1: 0.8, n: 3 },
      { z: 0.1, x: side * 0.4, w: 0.09, y0: 0.2, y1: 0.83, n: 3 },
      { z: 0.6, x: side * 0.4, w: 0.1, y0: 0.2, y1: 0.85, n: 3 },
    ], PALETTE.yellow, { crease: 0.6 });
    // Pontones
    shape.loft([
      { z: -0.3, x: side * 0.62, w: 0.2, y0: 0.28, y1: 0.63, n: 4 },
      { z: 0.0, x: side * 0.64, w: 0.25, y0: 0.2, y1: 0.67, n: 4.5 },
      { z: 0.8, x: side * 0.62, w: 0.26, y0: 0.12, y1: 0.64, n: 4.5 },
    ], (segment, strip) => (segment === 2 ? BLACK : strip >= 2 && strip <= 4 ? SUIT : PALETTE.yellow), { crease: 0.5 });
    // Espejo: carcasa y soporte
    shape.add(new RoundedBoxGeometry(0.215, 0.098, 0.075, 3, 0.028), SUIT, { at: [side * 0.6, 0.955, -0.7], turn: [0, side * -0.36, 0], crease: 1 });
    shape.bar([side * 0.34, 0.75, -0.8], [side * 0.55, 0.94, -0.75], 0.011, CARBON, { flat: 2 });
    // Suspensión delantera
    for (const [z, y, reach] of [[-2.06, 0.46, 0.43], [-1.58, 0.54, 0.45], [-2.02, 0.26, 0.28], [-1.6, 0.26, 0.28]]) {
      shape.bar([side * 0.17, y, z], [side * 0.68, reach, AXLE.front], 0.014, CARBON, { flat: 2.6, sides: 8 });
    }
    shape.bar([side * 0.17, 0.4, -1.95], [side * 0.68, 0.36, AXLE.front - 0.12], 0.011, CARBON, { sides: 8 });
    // Alerón delantero: derivas
    shape.box(0.025, 0.27, 0.64, SUIT, { at: [side * 0.94, 0.21, -2.5] });
  }
  [[-2.66, 0.11, 0.34, CARBON, 0.05], [-2.46, 0.19, 0.26, PALETTE.yellow, 0.26], [-2.29, 0.28, 0.2, SUIT, 0.44]].forEach(([z, y, chord, paint, pitch]) => {
    shape.box(1.86, 0.022, chord, paint, { at: [0, y, z], turn: [-pitch, 0, 0] });
  });
  return shape.geometry();
}

/** Borde acolchado de la abertura y fondo oscuro, para que abajo del volante no se vea el piso. */
function tub() {
  const rim = [[-0.32, 0.83, 0.5], [-0.315, 0.825, 0.1], [-0.3, 0.805, -0.3], [-0.2, 0.785, -0.56], [0, 0.775, -0.66], [0.2, 0.785, -0.56], [0.3, 0.805, -0.3], [0.315, 0.825, 0.1], [0.32, 0.83, 0.5]];
  const curve = new THREE.CatmullRomCurve3(rim.map((p) => new THREE.Vector3(...p)));
  const shape = new Shape();
  shape.add(new THREE.TubeGeometry(curve, 48, 0.03, 10), '#1f1c27', { crease: 1.2 });
  const points = curve.getPoints(40);
  const positions = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const low = (p) => [p.x * 0.84, 0.36, Math.min(p.z * 0.82, p.z + 0.1)];
    positions.push(...a.toArray(), ...b.toArray(), ...low(a), ...b.toArray(), ...low(b), ...low(a));
    positions.push(...low(a), ...low(b), 0, 0.34, 0.1);
  }
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  walls.computeVertexNormals();
  shape.add(walls, '#14121a', { crease: null });
  // Columna de dirección y piernas del buzo
  shape.bar([0, 0.75, -0.48], [0, 0.66, -0.84], 0.035, BLACK);
  for (const side of [-1, 1]) shape.bar([side * 0.13, 0.5, 0.2], [side * 0.1, 0.56, -0.5], 0.075, SUIT, { sides: 12 });
  return shape.geometry();
}

function haloGeometry() {
  const shape = new Shape();
  const hoop = new THREE.CatmullRomCurve3([
    [-0.42, 0.9, 0.62], [-0.44, 1.12, 0.3], [-0.41, 1.25, -0.08], [-0.27, 1.298, -0.44], [0, 1.305, -0.64], [0.27, 1.298, -0.44], [0.41, 1.25, -0.08], [0.44, 1.12, 0.3], [0.42, 0.9, 0.62],
  ].map((p) => new THREE.Vector3(...p)));
  shape.add(new THREE.TubeGeometry(hoop, 56, 0.026, 12), CARBON, { crease: 1.2 });
  return shape.geometry();
}

function wheelGeometry() {
  const shape = new Shape();
  const outline = new THREE.Shape();
  outline.moveTo(-0.085, 0.078);
  outline.lineTo(0.085, 0.078);
  outline.quadraticCurveTo(0.112, 0.078, 0.117, 0.05);
  outline.lineTo(0.112, 0.012);
  outline.lineTo(0.114, -0.03);
  outline.quadraticCurveTo(0.1, -0.08, 0.062, -0.088);
  outline.lineTo(-0.062, -0.088);
  outline.quadraticCurveTo(-0.1, -0.08, -0.114, -0.03);
  outline.lineTo(-0.112, 0.012);
  outline.lineTo(-0.117, 0.05);
  outline.quadraticCurveTo(-0.112, 0.078, -0.085, 0.078);
  shape.add(new THREE.ExtrudeGeometry(outline, { depth: 0.02, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 10 }), '#23202b', { at: [0, 0, -0.02] });
  for (const side of [-1, 1]) {
    const grip = new THREE.CatmullRomCurve3([[0.098, 0.074, -0.01], [0.132, 0.062, -0.008], [0.148, 0.02, -0.004], [0.147, -0.03, -0.004], [0.128, -0.07, -0.008], [0.088, -0.084, -0.01]].map(([x, y, z]) => new THREE.Vector3(x * side, y, z)));
    shape.add(new THREE.TubeGeometry(grip, 30, 0.0165, 12), (x, y, z, t) => { const segment = Math.floor(t / 24); return segment < 4 || segment > 24 ? PALETTE.yellow : '#3f3a4a'; }, { crease: 1.2 });
    // Levas
    shape.box(0.05, 0.034, 0.006, '#8f8aa3', { at: [side * 0.1, 0.034, -0.045], turn: [0, side * 0.25, 0] });
  }
  const buttons = [
    [-0.093, 0.052, '#ea4a3d'], [-0.096, 0.029, '#37a7e8'], [-0.094, -0.004, '#ffcf24'], [-0.092, -0.028, '#ffffff'],
    [0.093, 0.052, '#37d68b'], [0.096, 0.029, '#ffffff'], [0.094, -0.004, '#ea4a3d'], [0.092, -0.028, '#b184ff'],
  ];
  for (const [x, y, paint] of buttons) {
    shape.cylinder(0.0095, 0.0095, 0.006, 16, '#0f0d14', { at: [x, y, 0.005], turn: [Math.PI / 2, 0, 0] });
    shape.cylinder(0.0065, 0.0072, 0.009, 16, paint, { at: [x, y, 0.009], turn: [Math.PI / 2, 0, 0] });
  }
  for (const [x, paint] of [[-0.048, '#ffcf24'], [0, '#ea4a3d'], [0.048, '#37a7e8']]) {
    shape.cylinder(0.0125, 0.0145, 0.014, 12, '#0f0d14', { at: [x, -0.058, 0.01], turn: [Math.PI / 2, 0, 0] });
    shape.box(0.003, 0.012, 0.003, paint, { at: [x, -0.053, 0.0178] });
  }
  shape.add(new RoundedBoxGeometry(0.142, 0.083, 0.012, 2, 0.005), '#0c0b10', { at: [0, 0.011, 0.004], crease: 1 });
  return shape.geometry();
}

/** Mano derecha sobre la empuñadura, en coordenadas del volante. La izquierda es su espejo. */
function gloveGeometry(side) {
  const shape = new Shape();
  const x = (n) => n * side;
  const finger = (points, radius, paint = GLOVE) => {
    const curve = new THREE.CatmullRomCurve3(points.map(([a, b, c]) => new THREE.Vector3(x(a), b, c)));
    shape.add(new THREE.TubeGeometry(curve, 10, radius, 9), paint, { crease: 1.3 });
    shape.sphere(radius, 2, paint, { at: curve.getPointAt(1).toArray(), crease: 1 });
    shape.sphere(radius, 2, paint, { at: curve.getPointAt(0).toArray(), crease: 1 });
  };
  shape.add(new RoundedBoxGeometry(0.05, 0.094, 0.078, 4, 0.023), GLOVE, { at: [x(0.178), -0.006, -0.002], turn: [0.1, x(0.28), x(-0.1)], crease: 1 });
  shape.add(new RoundedBoxGeometry(0.012, 0.06, 0.05, 3, 0.005), SUIT, { at: [x(0.2025), -0.004, -0.006], turn: [0.1, x(0.28), x(-0.1)], crease: 1 });
  for (let i = 0; i < 4; i++) {
    const y = 0.034 - i * 0.0235;
    finger([[0.184, y, -0.03], [0.17, y, -0.047], [0.148, y + 0.001, -0.044], [0.129, y + 0.002, -0.03]], 0.0122);
  }
  finger([[0.172, 0.02, 0.026], [0.156, 0.043, 0.032], [0.134, 0.056, 0.022]], 0.0135);
  // Puño elástico
  shape.cylinder(0.034, 0.037, 0.034, 16, SUIT, { at: [x(0.196), -0.058, 0.034], turn: [0.72, 0, x(0.2)] });
  shape.cylinder(0.0375, 0.0375, 0.01, 16, PALETTE.yellow, { at: [x(0.199), -0.068, 0.0425], turn: [0.72, 0, x(0.2)] });
  return shape.geometry();
}

function tyreTexture() {
  const random = seeded(17);
  return canvasTexture(256, 512, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = random() > 0.5 ? `rgba(0,0,0,${0.1 + random() * 0.25})` : `rgba(255,255,255,${random() * 0.5})`;
      ctx.fillRect(random() * w, random() * h, 4 + random() * 34, 2 + random() * 12);
    }
  }, { repeat: true });
}

function createDash() {
  const texture = canvasTexture(512, 300, () => {});
  const ctx = texture.image.getContext('2d');
  let last = '';
  return {
    texture,
    draw({ gear, speed, position, lap, laps, delta, draft }) {
      const key = [gear, speed, position, lap, laps, delta, draft].join('|');
      if (key === last) return;
      last = key;
      const w = 512;
      ctx.fillStyle = '#0d0b14';
      ctx.fillRect(0, 0, w, 300);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillStyle = PALETTE.yellow;
      ctx.font = `800 218px ${FONT}`;
      ctx.fillText(gear, w / 2, 156);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 82px ${FONT}`;
      ctx.fillText(speed, 88, 118);
      ctx.fillText(`P${position}`, w - 88, 118);
      ctx.font = `600 28px ${FONT}`;
      ctx.fillStyle = '#a79fcb';
      ctx.fillText('km/h', 88, 172);
      ctx.fillText(`vuelta ${lap}/${laps}`, w - 88, 172);
      ctx.fillStyle = draft ? '#37d68b' : '#241f36';
      ctx.fillRect(20, 226, 138, 50);
      ctx.fillStyle = draft ? '#0d0b14' : '#5d5580';
      ctx.font = `700 27px ${FONT}`;
      ctx.fillText('REBUFO', 89, 253);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 34px ${FONT}`;
      ctx.fillText(delta, w - 96, 253);
      texture.needsUpdate = true;
    },
  };
}

export function createCockpit({ environment, mirror }) {
  const scene = new THREE.Scene();
  scene.environment = environment;
  scene.environmentIntensity = 0.62;
  const ambient = new THREE.HemisphereLight('#efe6f6', '#b99f98', 1.5);
  const sun = new THREE.DirectionalLight(PALETTE.sun, 3.4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -1.7, right: 1.7, top: 1.9, bottom: -1.9, near: 0.5, far: 9 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.006;
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 2.4;
  sun.target.position.set(0, 0.6, -1.1);
  scene.add(ambient, sun, sun.target);

  const paint = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.16 });
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 });
  const lining = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const satin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.1 });
  const body = new THREE.Group();
  scene.add(body);
  const add = (geometry, material, parent = body) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  add(chassis(), paint);
  add(tub(), lining);
  add(haloGeometry(), satin);

  // El pilar del halo tapa justo el centro de la vista. Con dos ojos el cerebro lo borra: acá queda apenas insinuado.
  const pillar = new THREE.Mesh(
    new Shape().bar([0, 1.29, -0.63], [0, 0.77, -0.84], 0.018, CARBON, { sides: 12 }).geometry(),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, transparent: true, opacity: 0.13, depthWrite: false }),
  );
  body.add(pillar);

  // Espejos: muestran la cámara trasera, cada uno su mitad y con izquierda y derecha invertidas.
  for (const side of [-1, 1]) {
    const geometry = new THREE.PlaneGeometry(0.188, 0.074);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i);
      uv.setX(i, side < 0 ? 0.985 - u * 0.485 : 0.5 - u * 0.485);
    }
    const glass = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: mirror }));
    glass.position.set(side * 0.6 - side * 0.0135, 0.955, -0.7 + 0.0362);
    glass.rotation.y = side * -0.36;
    body.add(glass);
  }

  // Ruedas delanteras
  const rubber = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
  const tread = tyreTexture();
  tread.repeat.set(1, 3);
  const tyre = createTyre(0.36, 0.31, PALETTE.yellow, 40);
  const wheels = [-1, 1].map((side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.83, 0.36, AXLE.front);
    const mesh = add(tyre, rubber, pivot);
    // Banda de rodamiento con marcas, para que se note el giro.
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3612, 0.3612, 0.176, 48, 1, true).rotateZ(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#3d3a47', map: tread, roughness: 0.85 }),
    );
    band.receiveShadow = true;
    mesh.add(band);
    body.add(pivot);
    return { pivot, mesh };
  });

  // Volante
  const wheel = new THREE.Group();
  wheel.position.copy(WHEEL_AT);
  wheel.rotation.x = WHEEL_TILT;
  const rotor = new THREE.Group();
  wheel.add(rotor);
  body.add(wheel);
  add(wheelGeometry(), satin, rotor);
  const dash = createDash();
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.0762), new THREE.MeshBasicMaterial({ map: dash.texture, toneMapped: false }));
  screen.position.set(0, 0.011, 0.0104);
  rotor.add(screen);
  const leds = Array.from({ length: 13 }, (_, i) => {
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.0041, 14), new THREE.MeshBasicMaterial({ color: '#3a3548', toneMapped: false }));
    led.position.set((i - 6) * 0.0122, 0.0665, 0.0046);
    rotor.add(led);
    return led;
  });
  const ledTone = (i) => (i < 5 ? '#37d68b' : i < 10 ? '#ff4538' : '#a577ff');
  for (const side of [-1, 1]) add(gloveGeometry(side), matte, rotor);

  // Antebrazos: unen la muñeca, que gira con el volante, con un codo fijo.
  const arms = [-1, 1].map((side) => {
    const shape = new Shape();
    shape.cylinder(0.036, 0.058, 1, 16, SUIT, { at: [0, 0, 0], crease: 1 });
    const mesh = add(shape.geometry(), matte);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.94, 0.01), new THREE.MeshStandardMaterial({ color: PALETTE.yellow, roughness: 0.7 }));
    stripe.position.set(0, 0, 0.0475);
    stripe.rotation.x = -0.022;
    mesh.add(stripe);
    return { mesh, wrist: new THREE.Vector3(side * 0.2, -0.066, 0.04), elbow: new THREE.Vector3(side * 0.37, 0.44, 0.06) };
  });

  const camera = new THREE.PerspectiveCamera(62, 1, 0.03, 12);
  camera.position.copy(EYE);
  const sunLocal = new THREE.Vector3();
  const wrist = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const upward = new THREE.Vector3(0, 1, 0);
  let spin = 0;
  let light = 1;

  return {
    scene, camera,
    /** `shade`: 0 a pleno sol, 1 bajo la copa de un árbol o un arco. */
    update({ v, steer, rpm, heading, shade = 0, vibration = 0, info, clock }, dt) {
      rotor.rotation.z = -steer * WHEEL_TURN;
      spin = (spin + (v / 0.36) * dt) % (Math.PI * 2);
      for (const { pivot, mesh } of wheels) {
        mesh.rotation.x = -spin;
        pivot.rotation.y = -steer * 0.3;
        pivot.position.y = 0.36 + Math.sin(clock * 61 + pivot.position.x * 9) * 0.003 * Math.min(1, v / 40) + vibration * Math.sin(clock * 90 + pivot.position.x * 5) * 0.012;
      }
      for (const { mesh, wrist: local, elbow } of arms) {
        wrist.copy(local).applyAxisAngle(direction.set(0, 0, 1), rotor.rotation.z).applyAxisAngle(direction.set(1, 0, 0), WHEEL_TILT).add(WHEEL_AT);
        direction.copy(wrist).sub(elbow);
        mesh.scale.set(1, direction.length(), 1);
        mesh.position.copy(elbow).add(wrist).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(upward, direction.normalize());
      }
      leds.forEach((led, i) => {
        const on = rpm > 0.46 + i * 0.039;
        led.material.color.set(on && (rpm < 0.975 || Math.sin(clock * 50) > 0) ? ledTone(i) : '#3a3548');
      });
      dash.draw(info);
      // El sol queda fijo en el mundo: al doblar, la luz barre el habitáculo.
      sunLocal.copy(SUN).applyAxisAngle(upward, -heading);
      sun.position.copy(sun.target.position).addScaledVector(sunLocal, 4.5);
      light += (1 - shade * 0.82 - light) * (1 - Math.exp(-dt * 22));
      sun.intensity = 3.4 * light;
      ambient.intensity = 1.15 + 0.35 * light;
    },
  };
}
