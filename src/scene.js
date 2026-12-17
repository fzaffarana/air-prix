// Dirección de cámara y dibujo: une el circuito, los autos y el cockpit con el estado de la carrera.
import * as THREE from 'three';
import { clamp } from './motion.js';
import { frameAt } from './track.js';
import { DRIVERS } from './race.js';
import { createCarModel } from './car-model.js';
import { createCockpit } from './cockpit.js';
import { createCircuit, createEnvironment, createGuide, createSky, PALETTE, SUN } from './world.js';
import { createScenery } from './scenery.js';
import { createNameTags } from './name-tags.js';

const SHADOW_SIZE = 140;
const SHADOW_MAP = 2048;
const ease = (t) => t * t * (3 - 2 * t);
const contrast = { VEG: '#fff5e8', IBA: '#f4f2ee', MON: '#ffcf24', QUI: '#2a2148', BIA: '#ea4a3d', SAL: '#fff5e8', DUA: '#37d68b' };

export function createScene(container, race) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { track } = race;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.autoClear = false;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const environment = createEnvironment(renderer);
  scene.environment = environment;
  scene.environmentIntensity = 0.55;
  scene.fog = new THREE.Fog('#e6cbd3', 160, 1700);
  scene.add(createSky(), new THREE.HemisphereLight('#efe6f6', '#cdb3a0', 1.6));
  const sun = new THREE.DirectionalLight(PALETTE.sun, 3.5);
  sun.castShadow = true;
  const half = SHADOW_SIZE / 2;
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 420 });
  sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);

  const slots = [...race.rivals.map((r) => ({ s: r.total, d: r.grid })), { s: race.player.total, d: race.player.d }];
  scene.add(createCircuit(track, slots));
  const scenery = createScenery(track);
  scene.add(scenery.group);
  const guide = createGuide(track);
  scene.add(guide.mesh);

  // Modelos de los rivales: cambian con cada carrera online (cantidad, colores).
  let rivals = [];
  const tags = createNameTags();
  scene.add(tags.group);
  const shown = new Map(); // clave de colores → modelo, para reusar entre carreras
  function setRivals(list) {
    for (const model of rivals) model.group.visible = false;
    const used = new Set();
    rivals = list.map((rival) => {
      const accent = contrast[rival.short] ?? (rival.human ? '#2a2148' : '#fff5e8');
      const key = `${rival.color}|${accent}`;
      let model = [...(shown.get(key) ?? [])].find((m) => !used.has(m));
      if (!model) {
        model = createCarModel({ base: rival.color, accent, helmet: rival.human ? '#fff6e6' : accent });
        scene.add(model.group);
        shown.set(key, [...(shown.get(key) ?? []), model]);
      }
      used.add(model);
      model.group.visible = true;
      return model;
    });
    tags.set(list);
  }
  setRivals(DRIVERS);
  // El auto propio: completo en la pantalla inicial, y desde adentro solo proyecta su sombra.
  const own = createCarModel({
    base: PALETTE.yellow, accent: '#5b4a9e', helmet: '#fff6e6', band: PALETTE.yellow, puppet: true,
    finish: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
  });
  scene.add(own.group);
  const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const materials = new Map();
  own.group.traverse((node) => { if (node.isMesh) materials.set(node, node.material); });
  const showOwnCar = (visible) => materials.forEach((material, mesh) => { mesh.material = visible ? material : ghost; });

  const mirror = new THREE.WebGLRenderTarget(1024, 208, { samples: 4, type: THREE.HalfFloatType });
  const rearCamera = new THREE.PerspectiveCamera(14.5, 1024 / 208, 2.4, 2600);
  const cockpit = createCockpit({ environment, mirror: mirror.texture });
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 2600);
  camera.layers.enable(1);

  let width = 1;
  let height = 1;
  let ratio = Math.min(window.devicePixelRatio, 2);
  function resize() {
    const rect = container.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height);
    camera.aspect = cockpit.camera.aspect = width / height;
  }
  new ResizeObserver(resize).observe(container);
  resize();

  let inside = false;
  let travel = null; // paso de la vista exterior al cockpit
  let clock = 0;
  let frames = 0;
  let slow = 0;
  let shake = 0;
  let lean = 0;
  let squat = 0;
  let wander = 0;
  const carMatrix = new THREE.Matrix4();
  const at = {};
  const position = new THREE.Vector3();
  const target = new THREE.Vector3();
  const from = { position: new THREE.Vector3(), target: new THREE.Vector3() };
  const axisX = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN).normalize();
  const axisY = new THREE.Vector3().crossVectors(SUN, axisX).normalize();

  showOwnCar(true);

  function followSun(x, z) {
    // El centro se mueve de a un texel entero: las sombras quedan quietas aunque el auto avance.
    const texel = SHADOW_SIZE / SHADOW_MAP;
    target.set(x, 0, z);
    const a = Math.round(target.dot(axisX) / texel) * texel;
    const b = Math.round(target.dot(axisY) / texel) * texel;
    const c = target.dot(SUN);
    sun.target.position.set(0, 0, 0).addScaledVector(axisX, a).addScaledVector(axisY, b).addScaledVector(SUN, c);
    sun.position.copy(sun.target.position).addScaledVector(SUN, 210);
  }

  function shadeAt(x, z) {
    let shade = 0;
    for (const tree of scenery.shade) {
      const dx = tree.x - (SUN.x / SUN.y) * (tree.h - 1) - x;
      const dz = tree.z - (SUN.z / SUN.y) * (tree.h - 1) - z;
      const reach = tree.r * 1.15;
      if (dx * dx + dz * dz < reach * reach) shade = Math.max(shade, 1 - (Math.hypot(dx, dz) / reach) ** 3);
    }
    return shade;
  }

  /** Toma exterior de la pantalla inicial, en coordenadas del auto. */
  function exterior(outPosition, outTarget) {
    const narrow = width < 760;
    const sway = reduced ? 0 : Math.sin(clock * 0.23) * 0.5;
    if (narrow) {
      outPosition.set(5.4 + sway, 2.1, -10.5);
      outTarget.set(0.3, 0.1, 0);
    } else {
      outPosition.set(6.6 + sway * 0.6, 1.5 + sway * 0.1, -6.9 + sway * 0.4);
      outTarget.set(1.12, 0.1, 0.86);
    }
    outPosition.applyMatrix4(carMatrix);
    outTarget.applyMatrix4(carMatrix);
  }

  function place(model, rival) {
    frameAt(track, rival.total, at);
    model.group.position.set(at.x + at.nx * rival.d, 0, at.z + at.nz * rival.d);
    // Los autos ajenos traen su propio ángulo respecto de la pista; los bots lo deducen de su corrimiento.
    model.group.rotation.y = at.heading + (rival.remote ? rival.yaw : -Math.atan2(rival.slide ?? 0, Math.max(rival.v, 8)));
    return at.curvature;
  }

  /** Compila el cockpit por adelantado: sin esto, la primera largada arranca con un tirón. */
  function warmUp() {
    const info = { gear: 'N', speed: 0, position: 8, lap: 1, laps: 1, delta: '', draft: false };
    cockpit.update({ v: 0, steer: 0, rpm: 0, heading: 0, info, clock: 0 }, 0.016);
    cockpit.camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(mirror);
    renderer.render(scene, rearCamera);
    renderer.setRenderTarget(null);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(cockpit.scene, cockpit.camera);
    renderer.compile(scene, camera); // incluye las etiquetas de nombre, que recién se ven al largar
    renderer.clear();
  }
  warmUp();

  return {
    /** Vuela desde la vista exterior hasta adentro del casco. `onBlink` coincide con el cierre de la visera. */
    enter(seconds, onBlink) {
      if (inside) return;
      travel = { time: 0, seconds: reduced ? 0.01 : seconds, onBlink, blinked: false };
      from.position.copy(camera.position);
    },
    leave() {
      inside = false;
      travel = null;
      showOwnCar(true);
    },
    get inside() { return inside; },
    setRivals,

    render({ info, head, guide: showGuide }, dt) {
      const { player } = race;
      const moving = race.phase === 'racing' || race.phase === 'finished' || race.phase === 'grid';
      const step = moving || race.phase === 'idle' ? dt : 0;
      clock += step;
      frames += 1;

      // Resolución adaptable: si el equipo no llega a 50 cuadros por segundo, baja la nitidez.
      if (dt > 0.0205 && dt < 0.05) slow += 1; else slow = Math.max(0, slow - 2);
      if (slow > 60 && ratio > 1) { ratio = Math.max(1, ratio * 0.82); slow = 0; resize(); }

      scenery.update(clock);
      scenery.setLights(race.lights);
      race.rivals.forEach((rival, i) => {
        const model = rivals[i];
        if (!model) return;
        model.group.visible = !rival.gone;
        if (rival.gone) return;
        const bend = place(model, rival);
        model.update({ v: rival.v, steer: rival.remote ? rival.steer : clamp(bend * 26, -1, 1), braking: rival.braking, lean: clamp(-bend * rival.v * rival.v * 0.0006, -0.025, 0.025) }, step, clock);
      });
      own.group.position.set(player.x, 0, player.z);
      own.group.rotation.y = player.heading;
      own.update({ v: player.v, steer: player.steer, braking: player.brake > 0.2 }, step, clock);
      own.head.rotation.set(head.pitch, head.yaw, head.roll, 'YXZ');
      carMatrix.makeRotationY(player.heading).setPosition(player.x, 0, player.z);

      const ahead = inside ? 34 : 6;
      followSun(player.x - Math.sin(player.heading) * ahead, player.z - Math.cos(player.heading) * ahead);
      guide.mesh.visible = showGuide && inside && race.phase !== 'finished';
      if (guide.mesh.visible) guide.update(player);

      // Cámara del cockpit: mira hacia donde dobla, cabecea al frenar y vibra con el piso.
      const speed = clamp(player.v / 90, 0, 1);
      const rough = player.kerb ? 1 : player.offtrack ? 1.3 : 0.12 + speed * 0.3;
      shake = Math.max(0, shake - dt * 3);
      if (race.shake > shake) shake = race.shake;
      const ease5 = 1 - Math.exp(-dt * 5);
      lean += (player.steer * player.grip - lean) * ease5;
      squat += (clamp(player.acceleration / 45, -1, 0.5) - squat) * ease5;
      wander += (clamp(player.steer, -1, 1) - wander) * (1 - Math.exp(-dt * 3.5));
      const jitter = reduced || !moving ? 0 : (rough * Math.min(1, player.v / 25) * 0.0016 + shake * 0.011);
      const inner = cockpit.camera;
      inner.position.set(lean * 0.018 + Math.sin(clock * 71) * jitter, 1.03 + Math.sin(clock * 83 + 1) * jitter * 1.4, 0.12 + squat * 0.02);
      inner.rotation.set(-0.1 + squat * 0.022 + Math.sin(clock * 67) * jitter, (reduced ? 0 : -wander * 0.11) + Math.sin(clock * 59) * jitter * 0.6, reduced ? 0 : -lean * 0.028, 'YXZ');
      const base = width / height < 1.25 ? 74 : 62;
      inner.fov = base + (reduced ? 0 : speed ** 1.6 * 9);

      if (travel) {
        travel.time += dt;
        if (!travel.blinked && travel.time > travel.seconds - 0.15) { travel.blinked = true; travel.onBlink?.(); }
        if (travel.time >= travel.seconds) { travel = null; inside = true; showOwnCar(false); }
      }
      if (inside) {
        inner.updateProjectionMatrix();
        inner.updateMatrixWorld();
        camera.fov = inner.fov;
        camera.matrixWorld.multiplyMatrices(carMatrix, inner.matrixWorld).decompose(camera.position, camera.quaternion, camera.scale);
      } else {
        exterior(position, target);
        let fov = width < 760 ? 40 : 34;
        if (travel) {
          // Sube por el costado, pasa sobre el hombro y entra al casco mirando al frente.
          const t = ease(clamp(travel.time / travel.seconds, 0, 1));
          const high = new THREE.Vector3(2.6, 2.7, 3.4).applyMatrix4(carMatrix);
          const eye = new THREE.Vector3(0, 1.0, 0.2).applyMatrix4(carMatrix);
          const look = new THREE.Vector3(0, 0.9, -14).applyMatrix4(carMatrix);
          const a = from.position.clone().lerp(high, t);
          const b = high.lerp(eye, t);
          position.copy(a.lerp(b, t));
          target.lerp(look, ease(clamp(t * 1.25, 0, 1)));
          fov += (62 - fov) * t;
        }
        camera.fov = fov;
        camera.position.copy(position);
        camera.lookAt(target);
      }
      camera.updateProjectionMatrix();
      // Los nombres aparecen con la largada: durante el semáforo taparían las luces.
      const racing = race.phase === 'racing' || race.phase === 'finished' || (race.resumeTo === 'racing' && (race.phase === 'paused' || race.phase === 'resuming'));
      tags.update(race.rivals, rivals, camera, { width, height }, { show: racing, inside, dt });

      renderer.shadowMap.needsUpdate = true;
      if (inside && frames % 2 === 0) {
        rearCamera.position.set(player.x, 1.12, player.z);
        rearCamera.rotation.set(-0.012, player.heading + Math.PI, 0, 'YXZ');
        renderer.setRenderTarget(mirror);
        renderer.clear();
        renderer.render(scene, rearCamera);
        renderer.setRenderTarget(null);
      }
      renderer.clear();
      renderer.render(scene, camera);
      if (inside) {
        cockpit.update({ v: moving ? player.v : 0, steer: player.steer, rpm: player.rpm, heading: player.heading, shade: shadeAt(player.x, player.z), vibration: rough > 0.9 ? Math.min(1, player.v / 30) : 0, info, clock }, Math.max(dt, 0.001));
        renderer.shadowMap.needsUpdate = true;
        renderer.clearDepth();
        renderer.render(cockpit.scene, cockpit.camera);
      }
    },
  };
}
