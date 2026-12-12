import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import "./style.css";

const $ = (selector) => document.querySelector(selector);
const sceneRoot = $("#scene");
const loading = $("#loading");
const fallback = $("#webgl-fallback");
const SEGMENT_LENGTH = 38;
const SEGMENT_COUNT = 7;
const LANES = [-3.1, 0, 3.1];
const clamp = THREE.MathUtils.clamp;

let renderer;
let scene;
let camera;
let player;
let playerRig;
let segments = [];
let state = "menu";
let score = 0;
let bonusScore = 0;
let distance = 0;
let best = 0;
let energy = 100;
let lives = 3;
let elapsed = 0;
let targetX = 0;
let jumpVelocity = 0;
let playerHeight = 0;
let shake = 0;
let lastFrame = 0;
let lastToast = 0;
const input = { left: false, right: false, sprint: false };
const materials = {};
const geometries = {};

try {
  best = Number(localStorage.getItem("neverEndingShiftBestDistance")) || 0;
} catch {}

function material(name, color, options = {}) {
  if (!materials[name]) {
    materials[name] = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.78,
      metalness: 0.02,
      ...options
    });
  }
  return materials[name];
}

function geometry(name, create) {
  if (!geometries[name]) geometries[name] = create();
  return geometries[name];
}

const boxGeometry = geometry("box", () => new THREE.BoxGeometry(1, 1, 1));
const sphereGeometry = geometry("sphere", () => new THREE.SphereGeometry(0.5, 16, 12));
const cylinderGeometry = geometry("cylinder", () => new THREE.CylinderGeometry(0.5, 0.5, 1, 12));
const capsuleGeometry = geometry("capsule", () => new THREE.CapsuleGeometry(0.16, 0.55, 4, 8));
const torusGeometry = geometry("torus", () => new THREE.TorusGeometry(0.105, 0.025, 8, 12));
const surfaceTextureCanvas = document.createElement("canvas");
surfaceTextureCanvas.width = surfaceTextureCanvas.height = 128;
const surfaceTextureContext = surfaceTextureCanvas.getContext("2d");
surfaceTextureContext.fillStyle = "#f4f1ea";
surfaceTextureContext.fillRect(0, 0, 128, 128);
for (let i = 0; i < 900; i++) {
  const shade = 224 + (i * 47 % 31);
  surfaceTextureContext.fillStyle = `rgba(${shade},${shade},${shade},.12)`;
  surfaceTextureContext.fillRect(i * 29 % 128, i * 71 % 128, 1, 1);
}
const surfaceTexture = new THREE.CanvasTexture(surfaceTextureCanvas);
surfaceTexture.colorSpace = THREE.SRGBColorSpace;
surfaceTexture.wrapS = surfaceTexture.wrapT = THREE.RepeatWrapping;
surfaceTexture.anisotropy = 4;
const officeBatchedMaterial = new THREE.MeshStandardMaterial({
  color: "#ffffff",
  map: surfaceTexture,
  vertexColors: true,
  roughness: 0.79,
  metalness: 0.04
});
const floorMaterial = material("floor", "#c5beb1", { roughness: 0.9 });
const carpetMaterial = material("carpet", "#54595c", { roughness: 0.98 });
const glassMaterial = material("glass", "#9ab1b9", { color: "#b7d1da", metalness: 0.08, roughness: 0.25, transparent: true, opacity: 0.32, depthWrite: false });
const darkMetal = material("dark-metal", "#343a3b", { metalness: 0.62, roughness: 0.35 });
const woodMaterial = material("wood", "#80644d", { color: "#ad8a67", roughness: 0.75 });
const screenMaterial = material("screen", "#91b6b8", { color: "#9cbab8", roughness: 0.25, emissive: "#304f4d", emissiveIntensity: 0.22 });
const coffeeCupMaterial = material("cup", "#eee8d8", { roughness: 0.34 });
const jacketMaterial = material("jacket", "#3b5162", { roughness: 0.82 });
const skinMaterial = material("skin", "#c99a7c", { roughness: 0.92 });
const hairMaterial = material("hair", "#3d302b", { roughness: 0.95 });
const pantsMaterial = material("pants", "#252c35", { roughness: 0.92 });
const shoeMaterial = material("shoes", "#171b20", { roughness: 0.72 });
const goldMaterial = material("gold", "#c9a675", { metalness: 0.6, roughness: 0.3 });

function makeRenderer() {
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: "high-performance"
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.setAttribute("aria-label", "3D office runner gameplay. Use A and D or arrow keys to move, Space to jump, Shift to sprint.");
  renderer.domElement.tabIndex = 0;
  sceneRoot.appendChild(renderer.domElement);
  sceneRoot.addEventListener("pointerdown", () => renderer.domElement.focus());
}

function addMesh(parent, geo, mat, position, scale, options = {}) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(...position);
  mesh.scale.set(...scale);
  mesh.castShadow = options.castShadow ?? false;
  mesh.receiveShadow = options.receiveShadow ?? false;
  if (options.rotation) mesh.rotation.set(...options.rotation);
  parent.add(mesh);
  return mesh;
}

function box(parent, mat, position, scale, options) {
  return addMesh(parent, boxGeometry, mat, position, scale, options);
}

function sphere(parent, mat, position, scale, options) {
  return addMesh(parent, sphereGeometry, mat, position, scale, options);
}

function cylinder(parent, mat, position, scale, options) {
  return addMesh(parent, cylinderGeometry, mat, position, scale, options);
}

function mergeStaticChildren(group) {
  group.updateMatrixWorld(true);
  const geometries = [];
  group.traverse(object => {
    if (!object.isMesh) return;
    const baked = object.geometry.clone();
    baked.applyMatrix4(object.matrixWorld);
    const color = object.material.color.clone();
    if (object.material.emissive) {
      color.add(object.material.emissive.clone().multiplyScalar(object.material.emissiveIntensity || 0));
    }
    color.r = THREE.MathUtils.clamp(color.r, 0, 1);
    color.g = THREE.MathUtils.clamp(color.g, 0, 1);
    color.b = THREE.MathUtils.clamp(color.b, 0, 1);
    const count = baked.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    baked.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometries.push(baked);
  });
  const merged = mergeGeometries(geometries);
  geometries.forEach(item => item.dispose());
  if (!merged) throw new Error("Unable to batch office geometry.");
  merged.computeBoundingSphere();
  const mesh = new THREE.Mesh(merged, officeBatchedMaterial);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.clear();
  group.add(mesh);
}

function mergeGlassPanes(group) {
  group.updateMatrixWorld(true);
  const geometries = [];
  group.traverse(object => {
    if (!object.isMesh) return;
    const baked = object.geometry.clone();
    baked.applyMatrix4(object.matrixWorld);
    geometries.push(baked);
  });
  const merged = mergeGeometries(geometries);
  geometries.forEach(item => item.dispose());
  if (!merged) throw new Error("Unable to batch office windows.");
  merged.computeBoundingSphere();
  return new THREE.Mesh(merged, glassMaterial);
}

function addLight(parent, color, intensity, distance, position) {
  const light = new THREE.PointLight(color, intensity, distance, 2);
  light.position.set(...position);
  parent.add(light);
  return light;
}

function createHumanoid({ seated = false, skin = skinMaterial, clothes = jacketMaterial } = {}) {
  const root = new THREE.Group();
  const torso = addMesh(root, capsuleGeometry, clothes, [0, seated ? 1.2 : 1.08, 0], [1, seated ? 0.84 : 1, 1], { castShadow: true });
  const neck = cylinder(root, skin, [0, seated ? 1.75 : 1.68, 0], [0.2, 0.19, 0.2]);
  const head = sphere(root, skin, [0, seated ? 1.98 : 1.92, 0], [0.39, 0.47, 0.37], { castShadow: true });
  const hair = sphere(root, hairMaterial, [0, seated ? 2.13 : 2.07, 0.025], [0.4, 0.24, 0.39]);
  const face = material("face-detail", "#272a2b", { roughness: 0.8 });
  sphere(root, face, [-0.105, seated ? 2 : 1.94, -0.17], [0.032, 0.042, 0.025]);
  sphere(root, face, [0.105, seated ? 2 : 1.94, -0.17], [0.032, 0.042, 0.025]);

  const legs = [];
  const arms = [];
  for (const sign of [-1, 1]) {
    const leg = addMesh(root, capsuleGeometry, pantsMaterial, [sign * 0.14, seated ? 0.62 : 0.43, 0.02], [0.8, seated ? 0.8 : 1, 0.8], { castShadow: true });
    const shoe = box(root, shoeMaterial, [sign * 0.14, 0.11, -0.12], [0.22, 0.16, 0.38], { castShadow: true });
    const arm = addMesh(root, capsuleGeometry, clothes, [sign * 0.32, seated ? 1.22 : 1.1, -0.02], [0.72, 0.8, 0.72], { castShadow: true });
    const hand = sphere(root, skin, [sign * 0.33, seated ? 0.93 : 0.88, -0.04], [0.12, 0.13, 0.12]);
    legs.push(leg);
    arms.push(arm);
    if (seated) {
      leg.rotation.x = -1.15;
      leg.position.set(sign * 0.15, 0.62, -0.29);
      shoe.position.set(sign * 0.15, 0.12, -0.58);
      arm.rotation.x = -0.7;
      arm.position.y = 1.22;
      hand.position.set(sign * 0.31, 1.02, -0.34);
    }
  }
  const lanyard = box(root, goldMaterial, [0, 1.12, -0.195], [0.035, 0.39, 0.02]);
  const badge = box(root, material("badge", "#e7dfca"), [0, 0.97, -0.21], [0.16, 0.18, 0.035]);
  const group = new THREE.Group();
  group.add(root);
  return { group, root, legs, arms, torso, neck, head, hair, lanyard, badge, seated };
}

function createCoffee(parent, x, z) {
  const cup = new THREE.Group();
  cylinder(cup, coffeeCupMaterial, [0, 0.34, 0], [0.27, 0.52, 0.27], { castShadow: true });
  cylinder(cup, material("coffee", "#51382c", { roughness: 0.45 }), [0, 0.6, 0], [0.225, 0.025, 0.225]);
  cylinder(cup, material("lid", "#ddd4c4"), [0, 0.62, 0], [0.29, 0.055, 0.29]);
  const handle = addMesh(cup, torusGeometry, coffeeCupMaterial, [0.145, 0.37, 0], [1, 1, 1]);
  handle.rotation.y = Math.PI / 2;
  mergeStaticChildren(cup);
  cup.position.set(x, 0.95, z);
  parent.add(cup);
  const halo = new THREE.Mesh(
    geometry("coffee-halo", () => new THREE.TorusGeometry(0.39, 0.018, 6, 36)),
    material("coffee-halo", "#e7bd7d", { emissive: "#bf8950", emissiveIntensity: 0.65, roughness: 0.3 })
  );
  halo.rotation.x = Math.PI / 2;
  halo.position.set(x, 0.045, z);
  parent.add(halo);
  return { group: cup, halo, baseX: x, baseZ: z, collected: false };
}

function createObstacle(parent, kind, x, z) {
  const group = new THREE.Group();
  if (kind === "cart") {
    box(group, material("cart-top", "#777b78", { metalness: 0.45 }), [0, 0.8, 0], [1.35, 0.14, 0.75], { castShadow: true });
    box(group, material("cart-side", "#858781", { metalness: 0.4 }), [0, 0.46, 0], [1.22, 0.52, 0.62], { castShadow: true });
    for (const side of [-1, 1]) {
      cylinder(group, darkMetal, [side * 0.48, 0.14, 0.25], [0.12, 0.16, 0.12]);
      cylinder(group, darkMetal, [side * 0.48, 0.14, -0.25], [0.12, 0.16, 0.12]);
    }
  } else if (kind === "box") {
    const cardboard = material("cardboard", "#a47d52", { roughness: 0.96 });
    box(group, cardboard, [0, 0.57, 0], [1.08, 1.14, 0.92], { castShadow: true, receiveShadow: true });
    box(group, material("tape", "#d0b078"), [0, 1.15, 0], [0.11, 0.025, 0.94]);
    box(group, material("box-label", "#ded5c2"), [0.2, 0.65, -0.47], [0.27, 0.2, 0.02]);
  } else {
    const gray = material("printer", "#767a7c", { roughness: 0.65 });
    box(group, gray, [0, 0.63, 0], [1.2, 1.25, 0.92], { castShadow: true });
    box(group, material("printer-panel", "#42474b"), [0, 1.13, -0.47], [0.63, 0.17, 0.025]);
    box(group, material("paper", "#e6e1d6"), [0, 1.32, 0.03], [0.52, 0.025, 0.4]);
    box(group, material("printer-slot", "#272d30"), [0, 0.31, -0.47], [0.85, 0.11, 0.025]);
  }
  mergeStaticChildren(group);
  group.position.set(x, 0, z);
  parent.add(group);
  return { group, kind, baseX: x, baseZ: z, height: kind === "cart" ? 0.95 : 1.25, hit: false };
}

function createDesk(parent, x, z, side) {
  const desk = new THREE.Group();
  box(desk, woodMaterial, [0, 1.02, 0], [3.15, 0.16, 1.3], { castShadow: true, receiveShadow: true });
  for (const dx of [-1.34, 1.34]) {
    box(desk, darkMetal, [dx, 0.5, 0.03], [0.1, 1, 1.05]);
  }
  box(desk, material("monitor-case", "#292f33", { roughness: 0.48 }), [0.1, 1.67, -0.36], [1.15, 0.74, 0.11], { castShadow: true });
  box(desk, screenMaterial, [0.1, 1.68, -0.297], [1.02, 0.6, 0.014]);
  box(desk, darkMetal, [0.1, 1.25, -0.36], [0.1, 0.16, 0.1]);
  box(desk, darkMetal, [0.1, 1.16, -0.32], [0.48, 0.06, 0.45]);
  box(desk, material("keyboard", "#303538"), [0.2, 1.115, 0.2], [0.82, 0.05, 0.3]);
  box(desk, material("keyboard-light", "#878e89"), [0.2, 1.143, 0.2], [0.68, 0.008, 0.18]);
  cylinder(desk, darkMetal, [-1.05, 1.42, -0.32], [0.055, 0.72, 0.055]);
  cylinder(desk, goldMaterial, [-1.05, 1.8, -0.32], [0.35, 0.18, 0.35], { rotation: [0.25, 0, side * -0.2] });
  const mug = cylinder(desk, coffeeCupMaterial, [1.05, 1.23, -0.12], [0.24, 0.34, 0.24]);
  mug.castShadow = true;
  const plant = new THREE.Group();
  cylinder(plant, material("pot", "#91806a"), [0, 0.16, 0], [0.36, 0.34, 0.36]);
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 0.4;
    const leaf = sphere(plant, material("leaf", i % 2 ? "#52715b" : "#6f8b68"), [Math.cos(angle) * 0.11, 0.47 + (i % 2) * 0.1, Math.sin(angle) * 0.1], [0.13, 0.33, 0.12]);
    leaf.rotation.z = Math.cos(angle) * 0.35;
  }
  plant.position.set(-1.16, 1.1, 0.33);
  desk.add(plant);
  desk.position.set(x, 0, z);
  parent.add(desk);

  const chair = new THREE.Group();
  const fabric = material(`chair-${Math.sign(x)}`, side > 0 ? "#606b73" : "#555f69");
  box(chair, fabric, [0, 0.9, 0], [0.88, 0.88, 0.22], { castShadow: true });
  box(chair, fabric, [0, 0.4, -0.26], [0.9, 0.15, 0.75], { castShadow: true });
  cylinder(chair, darkMetal, [0, 0.15, 0], [0.12, 0.5, 0.12]);
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 0.4;
    cylinder(chair, darkMetal, [Math.cos(a) * 0.34, 0.07, Math.sin(a) * 0.34], [0.055, 0.09, 0.68], { rotation: [0, 0, -Math.cos(a) * 0.18] });
  }
  chair.position.set(x, 0, z + 1.2);
  parent.add(chair);
  const worker = createHumanoid({ seated: true, clothes: side > 0 ? material("npc-shirt-warm", "#655b55") : material("npc-shirt-cool", "#4d606a") });
  worker.group.position.set(x, 0, z + 1.05);
  parent.add(worker.group);
}

function createSegment(index) {
  const group = new THREE.Group();
  const scenery = new THREE.Group();
  const glassPanes = new THREE.Group();
  const roomColors = [
    { wall: "#898780", trim: "#776d61", mood: "#dbc9a6" },
    { wall: "#788184", trim: "#57666a", mood: "#c5d5d0" },
    { wall: "#8c827a", trim: "#74675d", mood: "#e1c4a0" },
    { wall: "#7e8582", trim: "#5e706a", mood: "#c4d2bc" },
    { wall: "#878284", trim: "#665e68", mood: "#d0c0d0" },
    { wall: "#7e858d", trim: "#5c6872", mood: "#c0d1dc" }
  ];
  const colors = roomColors[index % roomColors.length];
  const themedWall = material(`wall-theme-${index % roomColors.length}`, colors.wall);
  const trim = material(`trim-theme-${index % roomColors.length}`, colors.trim, { roughness: 0.75 });
  const lampGlow = material(`lamp-theme-${index % roomColors.length}`, colors.mood, {
    emissive: colors.mood, emissiveIntensity: 1.35, roughness: 0.28
  });

  box(scenery, floorMaterial, [0, -0.18, -SEGMENT_LENGTH / 2], [21, 0.36, SEGMENT_LENGTH], { receiveShadow: true });
  box(scenery, carpetMaterial, [0, 0.012, -SEGMENT_LENGTH / 2], [8.8, 0.018, SEGMENT_LENGTH], { receiveShadow: true });
  for (const x of [-4.47, 4.47]) {
    box(scenery, trim, [x, 0.035, -SEGMENT_LENGTH / 2], [0.055, 0.04, SEGMENT_LENGTH]);
  }
  for (const side of [-1, 1]) {
    const wallX = side * 10.65;
    box(scenery, themedWall, [wallX, 1.475, -SEGMENT_LENGTH / 2], [0.3, 2.95, SEGMENT_LENGTH], { receiveShadow: true });
    box(scenery, themedWall, [wallX, 6.75, -SEGMENT_LENGTH / 2], [0.3, 1.8, SEGMENT_LENGTH], { receiveShadow: true });
    const windowCenters = [-5, -16, -27];
    let panelStart = 0;
    for (const center of windowCenters) {
      const start = center + 3.6;
      const length = Math.max(0, panelStart - start);
      if (length > 0) {
        box(scenery, themedWall, [wallX, 4.4, (panelStart + start) / 2], [0.3, 2.95, length], { receiveShadow: true });
      }
      panelStart = center - 3.6;
    }
    if (panelStart > -SEGMENT_LENGTH) {
      const length = panelStart + SEGMENT_LENGTH;
      box(scenery, themedWall, [wallX, 4.4, (panelStart - SEGMENT_LENGTH) / 2], [0.3, 2.95, length], { receiveShadow: true });
    }
  }
  box(scenery, material("ceiling", "#99968d", { roughness: 0.92 }), [0, 7.65, -SEGMENT_LENGTH / 2], [21.6, 0.22, SEGMENT_LENGTH], { receiveShadow: true });
  for (const side of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const z = -5 - j * 11;
      box(glassPanes, glassMaterial, [side * 10.47, 4.4, z], [0.035, 2.8, 7.2]);
      box(scenery, trim, [side * 10.43, 2.95, z], [0.12, 0.12, 7.45]);
      box(scenery, trim, [side * 10.43, 5.85, z], [0.12, 0.1, 7.45]);
      box(scenery, trim, [side * 10.43, 4.4, z], [0.12, 2.95, 0.1]);
      box(scenery, trim, [side * 10.43, 4.4, z + 3.65], [0.12, 2.95, 0.1]);
    }
    const cityMaterial = material("night-city", "#28343c", { roughness: 1 });
    const cityLights = material("city-lights", "#e4c28a", { emissive: "#c79651", emissiveIntensity: 1.15 });
    for (let j = 0; j < 5; j++) {
      const z = -2 - j * 7.1 - (index % 2) * 1.7;
      const height = 4.2 + ((j * 3 + index) % 4) * 0.65;
      const x = side * (12.9 + (j % 2) * 0.8);
      box(scenery, cityMaterial, [x, height / 2 + 0.4, z], [3.2, height, 5.2]);
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 2; col++) {
          if ((j + row + col + index) % 3 === 0) continue;
          box(scenery, cityLights, [side * 11.27, 1.3 + row * 0.72, z - 0.8 + col * 1.5], [0.025, 0.15, 0.12]);
        }
      }
    }
    for (let j = 0; j < 2; j++) {
      const deskX = side * (7.4 + (j % 2) * 0.35);
      createDesk(scenery, deskX, -9 - j * 18, side);
      box(scenery, trim, [side * 10.38, 0.8, -4 - j * 19], [0.34, 1.55, 0.38], { castShadow: true });
    }
  }
  for (let j = 0; j < 3; j++) {
    const z = -6 - j * 12;
    box(scenery, material("light-recess", "#34383a", { roughness: 0.7 }), [0, 7.5, z], [2.4, 0.045, 4.1]);
    box(scenery, lampGlow, [0, 7.465, z], [2.08, 0.035, 3.68]);
    if (j === 1) {
      const lamp = addLight(group, colors.mood, 75, 12, [0, 7, z]);
      lamp.castShadow = false;
    }
  }
  for (let i = 0; i < 10; i++) {
    const z = -2 - i * 3.5;
    box(scenery, material("floor-joint", "#a19a8f", { roughness: 1 }), [0, 0.014, z], [8.72, 0.012, 0.018]);
  }

  const hazardData = [
    { x: LANES[(index * 2 + 1) % LANES.length], z: -28, kind: ["box", "printer", "cart"][index % 3] },
    { x: LANES[(index + 2) % LANES.length], z: -12, kind: ["printer", "cart", "box"][(index + 1) % 3] }
  ];
  const hazards = hazardData.map(item => createObstacle(group, item.kind, item.x, item.z));
  const coffees = [
    createCoffee(group, LANES[(index + 1) % LANES.length], -21),
    createCoffee(group, LANES[(index + 2) % LANES.length], -5)
  ];
  const label = ["OPEN OFFICE", "COPY ROOM", "MEETING WING", "BREAK AREA", "DESIGN STUDIO", "NORTH HALL"][index % 6];
  const signCanvas = document.createElement("canvas");
  signCanvas.width = 512;
  signCanvas.height = 128;
  const signContext = signCanvas.getContext("2d");
  signContext.fillStyle = "#29302f";
  signContext.fillRect(0, 0, 512, 128);
  signContext.fillStyle = colors.mood;
  signContext.fillRect(22, 20, 7, 88);
  signContext.font = "600 34px Segoe UI, sans-serif";
  signContext.fillStyle = "#f1eee5";
  signContext.fillText(label, 54, 72);
  signContext.font = "500 18px monospace";
  signContext.fillStyle = "#c9c4b8";
  signContext.fillText(`FLOOR 0${index % 6 + 1}  /  NIGHT OPERATIONS`, 54, 99);
  const signTexture = new THREE.CanvasTexture(signCanvas);
  signTexture.colorSpace = THREE.SRGBColorSpace;
  const signMaterial = material(`sign-${index % 6}`, "#ffffff", {
    map: signTexture,
    emissive: "#757165",
    emissiveMap: signTexture,
    emissiveIntensity: 0.38,
    roughness: 0.55
  });
  const sign = new THREE.Group();
  box(sign, signMaterial, [0, 4.9, -0.8], [1.9, 0.55, 0.12]);
  sign.position.set(-5.65, 0, -35.6);

  mergeStaticChildren(scenery);
  group.add(...scenery.children);
  scenery.clear();
  group.add(mergeGlassPanes(glassPanes));
  glassPanes.clear();
  group.add(sign);

  scene.add(group);
  return { group, hazards, coffees, label, index, lap: 0 };
}

function createPlayer() {
  const avatar = createHumanoid();
  avatar.group.position.set(0, 0, 0);
  avatar.group.scale.setScalar(1.08);
  scene.add(avatar.group);
  playerRig = avatar;
  player = avatar.group;
}

function buildOffice() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color("#171b20");
  scene.fog = new THREE.FogExp2("#171b20", 0.012);

  camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.1, 110);
  camera.position.set(0, 4.05, 8.7);
  camera.lookAt(0, 1.35, -8);

  const ambient = new THREE.HemisphereLight("#e3e7ed", "#5a5348", 2.1);
  scene.add(ambient);
  const sun = new THREE.DirectionalLight("#fff1d8", 3.3);
  sun.position.set(-5, 11, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(768, 768);
  sun.shadow.camera.left = -13;
  sun.shadow.camera.right = 13;
  sun.shadow.camera.top = 15;
  sun.shadow.camera.bottom = -12;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 36;
  sun.shadow.bias = -0.00015;
  sun.shadow.normalBias = 0.025;
  scene.add(sun);
  const fill = new THREE.DirectionalLight("#b5c7d9", 0.85);
  fill.position.set(5, 5, 5);
  scene.add(fill);

  for (let i = 0; i < SEGMENT_COUNT; i++) {
    const segment = createSegment(i);
    segment.group.position.z = -i * SEGMENT_LENGTH;
    segments.push(segment);
  }
  createPlayer();
}

function updateHud() {
  $("#score").textContent = String(score).padStart(6, "0");
  $("#distance").textContent = String(Math.floor(distance));
  $("#best").textContent = String(best);
  $("#energy-value").textContent = `${Math.ceil(energy)}%`;
  $("#energy-fill").style.width = `${energy}%`;
  $("#energy-fill").style.background = energy > 55
    ? "linear-gradient(90deg, #a4b879, #e7c281)"
    : energy > 25
      ? "linear-gradient(90deg, #c39b58, #e9c27a)"
      : "linear-gradient(90deg, #b8544b, #ec8c68)";
  $("#shift").textContent = String(1 + Math.floor(distance / 1800)).padStart(2, "0");
  $("#room-name").textContent = segments.find(item => item.group.position.z < 0 && item.group.position.z > -SEGMENT_LENGTH)?.label || "OFFICE";
  $("#hearts").innerHTML = [0, 1, 2].map(index => `<span class="${index >= lives ? "heart-lost" : ""}">♥</span>`).join("");
}

function toast(text) {
  const element = $("#toast");
  element.textContent = text;
  element.classList.add("visible");
  lastToast = performance.now();
}

function start() {
  state = "play";
  input.left = input.right = input.sprint = false;
  score = 0;
  bonusScore = 0;
  distance = 0;
  energy = 100;
  lives = 3;
  elapsed = 0;
  targetX = 0;
  player.position.x = 0;
  player.position.y = 0;
  jumpVelocity = 0;
  playerHeight = 0;
  shake = 0;
  segments.forEach((segment, index) => {
    segment.group.position.z = -index * SEGMENT_LENGTH;
    segment.index = index;
    segment.lap = 0;
    segment.hazards.forEach((hazard, hazardIndex) => {
      hazard.hit = false;
      hazard.group.visible = true;
      hazard.group.position.x = LANES[(index * (hazardIndex + 1) + hazardIndex + 1) % LANES.length];
      hazard.group.position.z = hazard.baseZ;
    });
    segment.coffees.forEach((coffee, coffeeIndex) => {
      coffee.collected = false;
      coffee.group.visible = true;
      coffee.halo.visible = true;
      coffee.group.position.x = LANES[(index + coffeeIndex + 1) % LANES.length];
      coffee.group.position.z = coffee.baseZ;
      coffee.halo.position.x = coffee.group.position.x;
      coffee.halo.position.z = coffee.baseZ;
    });
  });
  $("#menu").hidden = true;
  $("#game-over").hidden = true;
  $("#pause-screen").hidden = true;
  $("#hud").hidden = false;
  $("#touch-controls").hidden = !isTouchDevice();
  renderer.domElement.focus();
  updateHud();
  toast("SHIFT STARTED");
}

function pause() {
  if (state !== "play") return;
  state = "paused";
  $("#pause-screen").hidden = false;
  input.left = input.right = input.sprint = false;
}

function resume() {
  if (state !== "paused") return;
  state = "play";
  $("#pause-screen").hidden = true;
  lastFrame = performance.now();
}

function endShift(message) {
  state = "over";
  input.left = input.right = input.sprint = false;
  best = Math.max(best, Math.floor(distance));
  try { localStorage.setItem("neverEndingShiftBestDistance", String(best)); } catch {}
  $("#best").textContent = String(best);
  $("#end-message").textContent = message;
  $("#final-score").textContent = score.toLocaleString();
  $("#final-distance").textContent = Math.floor(distance).toLocaleString();
  $("#game-over").hidden = false;
  $("#touch-controls").hidden = true;
}

function jump() {
  if (state !== "play" || playerHeight > 0.02) return;
  jumpVelocity = 8.25;
}

function movePlayer(dt) {
  const direction = Number(input.right) - Number(input.left);
  player.position.x += (targetX - player.position.x) * (1 - Math.exp(-dt * 11));
  const stride = state === "play" ? Math.sin(elapsed * (input.sprint ? 17 : 12)) : Math.sin(elapsed * 2);
  playerRig.legs[0].rotation.x = playerHeight > 0.02 ? -0.5 : stride * 0.62;
  playerRig.legs[1].rotation.x = playerHeight > 0.02 ? 0.5 : -stride * 0.62;
  playerRig.arms[0].rotation.x = playerHeight > 0.02 ? -0.75 : -stride * 0.48;
  playerRig.arms[1].rotation.x = playerHeight > 0.02 ? -0.75 : stride * 0.48;
  player.position.y = playerHeight;
  player.rotation.y = direction ? direction * -0.11 : 0;
  camera.position.x += (player.position.x * 0.22 - camera.position.x) * (1 - Math.exp(-dt * 2.5));
  camera.lookAt(player.position.x * 0.17, 1.25 + playerHeight * 0.05, -8);
}

function moveSegments(dt, speed) {
  for (const segment of segments) {
    segment.group.position.z += speed * dt;
    for (const coffee of segment.coffees) {
      if (!coffee.collected) {
        coffee.group.rotation.y += dt * 1.7;
        coffee.group.position.y = 0.94 + Math.sin(elapsed * 2.3 + coffee.baseZ) * 0.08;
        coffee.halo.rotation.z += dt * 0.45;
      }
    }
  }
  for (const segment of segments) {
    if (segment.group.position.z <= SEGMENT_LENGTH) continue;
    const farthest = Math.min(...segments.map(part => part.group.position.z));
    segment.group.position.z = farthest - SEGMENT_LENGTH;
    segment.lap++;
    segment.index += SEGMENT_COUNT;
    segment.hazards.forEach((hazard, index) => {
      hazard.hit = false;
      hazard.group.visible = true;
      hazard.group.position.z = hazard.baseZ - (segment.lap % 2) * 4;
      const laneIndex = (segment.index * (index + 1) + index + 2 + segment.lap) % LANES.length;
      hazard.group.position.x = LANES[laneIndex];
    });
    segment.coffees.forEach((coffee, index) => {
      coffee.collected = false;
      coffee.group.visible = true;
      coffee.halo.visible = true;
      const laneIndex = (segment.index + index + 1 + segment.lap) % LANES.length;
      coffee.group.position.x = LANES[laneIndex];
      coffee.group.position.z = coffee.baseZ - (segment.lap % 2) * 4;
      coffee.halo.position.x = coffee.group.position.x;
      coffee.halo.position.z = coffee.group.position.z;
    });
  }
}

function checkCollisions() {
  for (const segment of segments) {
    for (const coffee of segment.coffees) {
      if (coffee.collected || !coffee.group.visible) continue;
      const z = segment.group.position.z + coffee.group.position.z;
      if (playerHeight < 1.45 && Math.abs(z) < 1.05 && Math.abs(player.position.x - coffee.group.position.x) < 1.05) {
        coffee.collected = true;
        coffee.group.visible = false;
        coffee.halo.visible = false;
        energy = Math.min(100, energy + 25);
        bonusScore += 125;
        toast("+125  ·  FRESH COFFEE");
      }
    }
    for (const hazard of segment.hazards) {
      if (hazard.hit || !hazard.group.visible) continue;
      const z = segment.group.position.z + hazard.group.position.z;
      if (playerHeight < hazard.height * 0.8 && Math.abs(z) < 1.05 && Math.abs(player.position.x - hazard.group.position.x) < 1.12) {
        hazard.hit = true;
        hazard.group.visible = false;
        lives--;
        energy = Math.max(0, energy - 12);
        shake = 0.3;
        toast(lives ? "WATCH YOUR STEP" : "SHIFT COMPLETE");
        if (lives <= 0) {
          endShift("The office furniture finally won.");
          return;
        }
      }
    }
  }
}

function update(dt) {
  const running = state === "play";
  const speed = running
    ? Math.min(12.8, 7.4 + elapsed * 0.045) * (input.sprint && energy > 0 ? 1.48 : 1)
    : 1.15;
  elapsed += running ? dt : 0;
  if (running) {
    const horizontalDirection = Number(input.right) - Number(input.left);
    targetX = clamp(targetX + horizontalDirection * dt * 6.4, -4.1, 4.1);
    if (input.sprint && energy > 0) energy = Math.max(0, energy - dt * 8.5);
    else energy = Math.max(0, energy - dt * 0.56);
    if (energy <= 0) input.sprint = false;
    if (playerHeight > 0 || jumpVelocity > 0) {
      playerHeight += jumpVelocity * dt;
      jumpVelocity -= 20.5 * dt;
      if (playerHeight < 0) { playerHeight = 0; jumpVelocity = 0; }
    }
    distance += speed * dt;
    score = Math.floor(distance * 10) + bonusScore;
    if (Math.floor(distance) > best) {
      best = Math.floor(distance);
      try { localStorage.setItem("neverEndingShiftBestDistance", String(best)); } catch {}
    }
    moveSegments(dt, speed);
    checkCollisions();
  } else if (state === "menu") {
    moveSegments(dt, speed);
  }
  movePlayer(dt);
  shake = Math.max(0, shake - dt);
  if (state === "play") updateHud();
  if (performance.now() - lastToast > 1200) $("#toast").classList.remove("visible");
  if (state === "play" && energy <= 0) endShift("You ran out of energy. The coffee machine is calling.");

  const targetExposure = energy < 22 && state === "play" ? 1.05 : 1.12;
  renderer.toneMappingExposure += (targetExposure - renderer.toneMappingExposure) * dt;
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake * 0.18;
    camera.position.y += (Math.random() - 0.5) * shake * 0.12;
  }
}

function render(now = performance.now()) {
  requestAnimationFrame(render);
  const dt = Math.min(0.04, Math.max(0, (now - lastFrame) / 1000 || 0));
  lastFrame = now;
  update(dt);
  renderer.render(scene, camera);
}

function isTouchDevice() {
  return window.matchMedia("(pointer: coarse)").matches;
}

function setTouchMove(direction, down) {
  if (direction < 0) input.left = down;
  else input.right = down;
}

function onKeyDown(event) {
  if (["Space", "ArrowLeft", "ArrowRight", "ArrowUp"].includes(event.code)) event.preventDefault();
  if ((event.code === "KeyP" || event.code === "Escape") && !event.repeat) {
    if (state === "play") pause();
    else if (state === "paused") resume();
  }
  if (["Space", "ArrowUp", "KeyW"].includes(event.code) && !event.repeat) {
    if (state === "menu" || state === "over") start();
    else if (state === "paused") resume();
    else jump();
  }
  if (event.code === "ArrowLeft" || event.code === "KeyA") input.left = true;
  if (event.code === "ArrowRight" || event.code === "KeyD") input.right = true;
  if (event.code === "ShiftLeft" || event.code === "ShiftRight") input.sprint = true;
}

function onKeyUp(event) {
  if (event.code === "ArrowLeft" || event.code === "KeyA") input.left = false;
  if (event.code === "ArrowRight" || event.code === "KeyD") input.right = false;
  if (event.code === "ShiftLeft" || event.code === "ShiftRight") input.sprint = false;
}

function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function boot() {
  try {
    makeRenderer();
    buildOffice();
    $("#start-button").addEventListener("click", start);
    $("#resume-button").addEventListener("click", resume);
    $("#retry-button").addEventListener("click", start);
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", () => {
      input.left = input.right = input.sprint = false;
      if (state === "play") pause();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && state === "play") pause();
    });
    renderer.domElement.addEventListener("pointerdown", (event) => {
      if (state === "play" && event.pointerType !== "mouse") jump();
    });
    for (const button of document.querySelectorAll("[data-move]")) {
      const direction = Number(button.dataset.move);
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        setTouchMove(direction, true);
      });
      button.addEventListener("pointerup", () => setTouchMove(direction, false));
      button.addEventListener("pointercancel", () => setTouchMove(direction, false));
      button.addEventListener("lostpointercapture", () => setTouchMove(direction, false));
    }
    $("#touch-jump").addEventListener("pointerdown", (event) => {
      event.preventDefault();
      if (state === "play") jump();
    });
    $("#menu-best").textContent = best ? `PERSONAL BEST  ·  ${best} M` : "A BRAND NEW NIGHT SHIFT";
    $("#best").textContent = String(best);
    lastFrame = performance.now();
    render(lastFrame);
    requestAnimationFrame(() => loading.classList.add("done"));
    window.setTimeout(() => { loading.hidden = true; }, 450);
    if (import.meta.env.DEV) {
      window.__officeRunnerDebug = () => ({
        state,
        score,
        distance: Math.floor(distance),
        energy: Math.floor(energy),
        lives,
        playerX: Number(player.position.x.toFixed(2)),
        playerHeight: Number(playerHeight.toFixed(2)),
        segmentCount: segments.length,
        drawCalls: renderer.info.render.calls
      });
    }
  } catch (error) {
    console.error("Unable to initialize the 3D office runner:", error);
    loading.hidden = true;
    fallback.hidden = false;
  }
}

boot();
