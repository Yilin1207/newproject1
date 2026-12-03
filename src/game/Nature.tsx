"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import {
  BufferGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, DoubleSide,
  Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, MeshStandardMaterial, Object3D, PlaneGeometry, RepeatWrapping,
  ShaderChunk, SRGBColorSpace, type Material,
} from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

/* Procedural nature for the district: valley terrain, wind-swept grass and flowers, trees, shrubs, river life and sky. */

type V2 = [number, number];
export type NatureProps = { storm: number; reducedMotion: boolean; quality: "high" | "low" };
type Part = { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry?: number; rx?: number; rz?: number; color: string };

function makeRng(seed: number) {
  let x = seed;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; };
}
function hash(x: number, z: number) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }
function valueNoise(x: number, z: number) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, z: number) {
  let sum = 0, amp = 0.5, f = 1;
  for (let i = 0; i < 4; i++) { sum += valueNoise(x * f, z * f) * amp; f *= 2.03; amp *= 0.5; }
  return sum / 0.9375;
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Ground height: flat inside the playable district, rolling hills beyond it, with a flat river valley. */
export function terrainHeight(x: number, z: number) {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  return smooth(31, 78, edge) * smooth(5, 22, Math.abs(z - 14)) * (3 + fbm(x * 0.024 + 3, z * 0.024 - 7) * 20);
}

const PATHS: [number, number, number, number][] = [[0, 0, 56, 3.6], [0, -19, 3.7, 26], [0, 7, 3.7, 9], [-12, -4, 4, 8], [12, -4, 4, 8], [-15, 4.4, 5, 3], [16, 7, 4.7, 8], [16, 23, 4.7, 12], [25, 0, 1.2, 11], [-25, 0, 1.2, 11]];
const SPOTS: V2[] = [[9, -3], [2, 4], [-20, -3], [-19, 6], [-15, 6], [-12, -2], [-6.9, 3.4], [6.9, -3.4], [-19, -3], [19, -3], [-21, 9], [12.3, 10], [19.7, 18], [-8, 19], [-5.2, -3.4], [5.1, 3.6], [-9, 9]];
const HOUSES: V2[] = [[-12, -26], [14, -28], [-29, -16], [30, -14]];

/** True where paths, buildings, the plaza, the river and gameplay props need a clear surface. */
function isBusy(x: number, z: number, margin = 0) {
  if (Math.hypot(x, z) < 7.2 + margin) return true;
  if (z > 10.7 - margin && z < 17.3 + margin) return true;
  if (Math.abs(Math.abs(x) - 12) < 4.8 + margin && z > -14 - margin && z < -5.2 + margin) return true;
  if (x > -17.9 - margin && x < -12.1 + margin && z > 5.8 - margin && z < 10.2 + margin) return true;
  if (HOUSES.some(([hx, hz]) => Math.hypot(x - hx, z - hz) < 4.6 + margin)) return true;
  return PATHS.some(([cx, cz, w, d]) => Math.abs(x - cx) < w / 2 + margin && Math.abs(z - cz) < d / 2 + margin);
}
const nearSpot = (x: number, z: number, r: number) => SPOTS.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < r);

/* ---------- wind ---------- */

const wind = { uTime: { value: 0 }, uWind: { value: 1 } };

/** Sways vertices in world space; `factor` is GLSL giving 0 at the anchored base and 1 where motion is strongest. */
function windy<T extends MeshStandardMaterial>(material: T, key: string, factor: string, amplitude: number, upNormals = false) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = wind.uTime;
    shader.uniforms.uWind = wind.uWind;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nuniform float uWind;")
      .replace("#include <project_vertex>", `
        vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        vec4 windWorld = modelMatrix * mvPosition;
        float windFactor = ${factor};
        float windWave = sin(uTime * 1.5 + windWorld.x * 0.31 + windWorld.z * 0.23) * 0.62
          + sin(uTime * 3.4 + windWorld.x * 1.07 - windWorld.z * 0.83) * 0.38;
        windWorld.xz += vec2(0.82, 0.48) * (windWave + 0.35 * (uWind - 1.0)) * uWind * ${amplitude.toFixed(3)} * windFactor;
        mvPosition = viewMatrix * windWorld;
        gl_Position = projectionMatrix * mvPosition;`);
    // Thin foliage keeps its upward normal on both faces so it is lit like the meadow it grows from.
    if (upNormals) shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>",
      ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"));
  };
  material.customProgramCacheKey = () => "wind-" + key;
  return material;
}

/** Creates a GPU resource once per mounted component and releases it on unmount. */
function useDisposable<T extends { dispose: () => void }>(factory: () => T) {
  const [value] = useState(factory);
  useEffect(() => () => value.dispose(), [value]);
  return value;
}

/** Recolours every instanced material under a group each frame (clouds and mountains darken in the storm). */
function useStormTint(group: RefObject<Group | null>, clearColor: string, stormColor: string, amount: number, glow = 0) {
  const colors = useMemo(() => ({ clear: new Color(clearColor), storm: new Color(stormColor) }), [clearColor, stormColor]);
  useFrame(() => group.current?.traverse(node => {
    if (!(node instanceof InstancedMesh) || !(node.material instanceof MeshStandardMaterial)) return;
    node.material.color.copy(colors.clear).lerp(colors.storm, amount * (node.userData.storm ?? 0));
    if (glow) node.material.emissiveIntensity = glow * (1 - (node.userData.storm ?? 0) * 0.9);
  }));
}

/* ---------- geometry ---------- */

function withColors(geometry: BufferGeometry, shade: (x: number, y: number, z: number) => number) {
  const p = geometry.attributes.position;
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) colors.fill(shade(p.getX(i), p.getY(i), p.getZ(i)), i * 3, i * 3 + 3);
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Lumpy, smooth-shaded sphere for foliage, shrubs and clouds: darker underneath, lit on top. */
function blobGeometry(detail: number, seed: number, lumps: number, dark: number) {
  const base = new IcosahedronGeometry(1, detail);
  base.deleteAttribute("normal"); base.deleteAttribute("uv");
  const geometry = mergeVertices(base); base.dispose();
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 3.1 + seed) * Math.sin(y * 2.7 + seed * 1.3) * Math.sin(z * 3.3 + seed * 0.7)
      + 0.5 * Math.sin(x * 6.3 - seed) * Math.sin(z * 5.9 + y * 4.1);
    const r = 1 + n * lumps;
    p.setXYZ(i, x * r, (y < -0.35 ? y * 0.82 : y) * r, z * r);
  }
  geometry.computeVertexNormals();
  return withColors(geometry, (_x, y) => dark + (1.06 - dark) * smooth(-1, 1, y));
}

/** Tuft of three tapered, slightly arched blades; base at y=0, tip at y=1. */
function tuftGeometry() {
  const positions: number[] = [], shades: number[] = [];
  const rows = [[0, 0.06], [0.45, 0.048], [0.8, 0.026], [1, 0]];
  [[0, 0, 0], [0.09, 0.05, 2.1], [-0.08, 0.07, 4.2]].forEach(([ox, oz, yaw], blade) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), lean = 0.22 + blade * 0.06;
    const at = (h: number, w: number) => { const lz = h * h * lean; return [ox + w * c + lz * s, h, oz - w * s + lz * c]; };
    for (let r = 0; r < 3; r++) {
      const [h0, w0] = rows[r], [h1, w1] = rows[r + 1];
      const quad = [at(h0, -w0), at(h0, w0), at(h1, w1), at(h0, -w0), at(h1, w1), at(h1, -w1)];
      const tris = w1 === 0 ? quad.slice(0, 3) : quad;
      tris.forEach(([x, y, z]) => { positions.push(x, y, z); shades.push(0.3 + 0.64 * Math.pow(y, 0.85)); });
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(positions.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  geometry.setAttribute("color", new Float32BufferAttribute(shades.flatMap(s => [s, s, s]), 3));
  return geometry;
}

/** Five-petal blossom facing up, with a warm centre. */
function blossomGeometry() {
  const positions: number[] = [], colors: number[] = [];
  const push = (x: number, y: number, z: number, c: [number, number, number]) => { positions.push(x, y, z); colors.push(...c); };
  const petal: [number, number, number] = [1, 1, 1], heart: [number, number, number] = [1, 0.78, 0.25];
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), pc = -s, ps = c;
    const p = (r: number, w: number, y: number) => [c * r + pc * w, y, s * r + ps * w] as const;
    // Oval petal as a small fan: narrow at the heart, widest two thirds out, rounded tip.
    const rim = [p(0.045, 0.026, 0.008), p(0.08, 0.04, 0.016), p(0.112, 0.03, 0.026), p(0.128, 0, 0.032), p(0.112, -0.03, 0.026), p(0.08, -0.04, 0.016), p(0.045, -0.026, 0.008)];
    const root = p(0.018, 0, 0.004);
    for (let k = 0; k < rim.length - 1; k++) { push(...root, petal); push(...rim[k], petal); push(...rim[k + 1], petal); }
  }
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2, b = (i + 1) / 6 * Math.PI * 2;
    push(0, 0.03, 0, heart); push(Math.cos(a) * 0.035, 0.02, Math.sin(a) * 0.035, heart); push(Math.cos(b) * 0.035, 0.02, Math.sin(b) * 0.035, heart);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(positions.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return geometry;
}

function wingGeometry() {
  const geometry = new BufferGeometry();
  const shape = [0, 0, 0.08, 0.95, 0, 0.42, 1, 0, -0.12, 0, 0, 0.08, 1, 0, -0.12, 0.55, 0, -0.5, 0, 0, 0.08, 0.55, 0, -0.5, 0, 0, -0.18];
  geometry.setAttribute("position", new Float32BufferAttribute(shape, 3));
  geometry.computeVertexNormals();
  return withColors(geometry, (x) => 0.55 + 0.5 * x);
}

/* ---------- instancing ---------- */

const dummy = new Object3D();
const tint = new Color();
function fill(mesh: InstancedMesh | null, parts: Part[]) {
  if (!mesh) return;
  parts.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0);
    dummy.scale.set(p.sx, p.sy, p.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, tint.set(p.color));
  });
  mesh.count = parts.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}

function Instances({ geometry, material, parts, shadow = false, receive = true }: { geometry: BufferGeometry; material: Material; parts: Part[]; shadow?: boolean; receive?: boolean }) {
  const mesh = useRef<InstancedMesh>(null);
  useLayoutEffect(() => fill(mesh.current, parts), [parts]);
  return <instancedMesh ref={mesh} args={[geometry, material, Math.max(1, parts.length)]} castShadow={shadow} receiveShadow={receive} frustumCulled={false} />;
}

const pick = <T,>(list: T[], r: number) => list[Math.floor(r * list.length) % list.length];

/* ---------- terrain ---------- */

function useMeadowDetail() {
  return useDisposable(() => {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d")!; const random = makeRng(47);
    ctx.fillStyle = "#e9f1dc"; ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 22000; i++) {
      ctx.fillStyle = ["rgba(96,128,70,.20)", "rgba(255,255,235,.30)", "rgba(120,150,80,.18)", "rgba(210,225,160,.25)"][i % 4];
      ctx.fillRect(random() * 512, random() * 512, 1 + random() * 2, 3 + random() * 6);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace; texture.wrapS = texture.wrapT = RepeatWrapping; texture.repeat.set(70, 70); texture.anisotropy = 8;
    return texture;
  });
}

const MEADOW = ["#5f9f3f", "#79b247", "#8fbf4e", "#4f8f3c", "#a8c85a", "#6aa846"].map(c => new Color(c));
const SLOPE = new Color("#4e7f3d");

function Terrain({ width, z0, z1 }: { width: number; z0: number; z1: number }) {
  const detail = useMeadowDetail();
  const geometry = useDisposable(() => {
    const depth = z1 - z0;
    const g = new PlaneGeometry(width, depth, Math.round(width / 3), Math.round(depth / 3));
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0, (z0 + z1) / 2);
    const p = g.attributes.position, colors = new Float32Array(p.count * 3), c = new Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), h = terrainHeight(x, z);
      p.setY(i, h);
      const n = fbm(x * 0.06, z * 0.06), m = fbm(x * 0.21 + 9, z * 0.21 - 4);
      const k = Math.min(MEADOW.length - 1.001, Math.max(0, n * 1.6 - 0.3) * (MEADOW.length - 1));
      c.copy(MEADOW[Math.floor(k)]).lerp(MEADOW[Math.ceil(k)], k % 1).multiplyScalar(0.88 + m * 0.24);
      c.lerp(SLOPE, smooth(2, 14, h) * 0.55);
      c.toArray(colors, i * 3);
    }
    g.setAttribute("color", new Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  });
  return <mesh geometry={geometry} position={[0, -0.045, 0]} receiveShadow><meshStandardMaterial vertexColors map={detail} roughness={1} /></mesh>;
}

/* ---------- grass & flowers ---------- */

const GRASS = ["#72b44a", "#84c053", "#62a845", "#97c75c", "#579c42", "#a6cb63", "#7aba4f"];
const PETALS = ["#ff8fb8", "#f0559e", "#fff8ec", "#ffd43b", "#b18aff", "#71a9ff", "#ff6150", "#ffa24a", "#ffffff", "#ffc2dc"];

const Meadow = memo(function Meadow({ quality }: { quality: NatureProps["quality"] }) {
  const tuft = useDisposable(tuftGeometry);
  const stem = useDisposable(() => new CylinderGeometry(0.012, 0.016, 1, 4, 1).translate(0, 0.5, 0));
  const blossom = useDisposable(blossomGeometry);
  const grassMaterial = useDisposable(() => windy(new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.95 }), "grass", "pow(clamp(position.y, 0.0, 1.0), 1.5)", 0.2, true));
  const stemMaterial = useDisposable(() => windy(new MeshStandardMaterial({ color: "#5f9a3c", roughness: 0.9 }), "stem", "clamp(position.y, 0.0, 1.0)", 0.2));
  const petalMaterial = useDisposable(() => windy(new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.7, emissive: "#ffffff", emissiveIntensity: 0.04 }), "petal", "1.0", 0.2, true));
  const { grass, stems, blooms } = useMemo(() => {
    const random = makeRng(578), grass: Part[] = [], stems: Part[] = [], blooms: Part[] = [];
    const total = quality === "high" ? 17000 : 7000;
    for (let i = 0, tries = 0; i < total && tries < total * 3; tries++) {
      const x = random() * 84 - 42, z = random() * 84 - 42;
      if (isBusy(x, z, 0.15) || Math.abs(z - 14) < 4) continue;
      const near = nearSpot(x, z, 1.7), edge = Math.max(Math.abs(x), Math.abs(z));
      const lush = 0.75 + fbm(x * 0.15, z * 0.15) * 0.6;
      const h = (near ? 0.18 : edge > 27 ? 0.5 + random() * 0.45 : 0.22 + random() * 0.22) * lush;
      const w = 0.8 + random() * 0.6;
      grass.push({ x, y: terrainHeight(x, z) - 0.05, z, sx: w, sy: h, sz: w, ry: random() * Math.PI * 2, color: pick(GRASS, (random() + fbm(x * 0.08, z * 0.08)) / 2) });
      i++;
    }
    // Flower meadows: patches with a dominant colour plus a sprinkle of others.
    const patches = quality === "high" ? 90 : 46;
    for (let p = 0, tries = 0; p < patches && tries < 600; tries++) {
      const cx = random() * 76 - 38, cz = random() * 76 - 38;
      if (isBusy(cx, cz, 1) || nearSpot(cx, cz, 2.4)) continue;
      p++;
      const main = pick(PETALS, random()), radius = 1.4 + random() * 2.4, count = 22 + Math.floor(random() * 32);
      for (let f = 0; f < count; f++) {
        const a = random() * Math.PI * 2, r = Math.sqrt(random()) * radius, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        if (isBusy(x, z, 0.1) || nearSpot(x, z, 1.4)) continue;
        const y = terrainHeight(x, z) - 0.04, h = 0.3 + random() * 0.32, s = 1.3 + random() * 0.8;
        stems.push({ x, y, z, sx: 1, sy: h, sz: 1, color: "#ffffff" });
        blooms.push({ x, y: y + h, z, sx: s, sy: s, sz: s, ry: random() * 6.3, rx: (random() - 0.5) * 0.5, rz: (random() - 0.5) * 0.5, color: random() < 0.72 ? main : pick(PETALS, random()) });
      }
    }
    return { grass, stems, blooms };
  }, [quality]);
  return <group>
    <Instances geometry={tuft} material={grassMaterial} parts={grass} />
    <Instances geometry={stem} material={stemMaterial} parts={stems} />
    <Instances geometry={blossom} material={petalMaterial} parts={blooms} />
  </group>;
});

/* ---------- trees ---------- */

type TreeKind = "oak" | "birch" | "pine" | "maple";
const CROWNS: Record<Exclude<TreeKind, "pine">, string[]> = {
  oak: ["#4f9a3a", "#62ab42", "#3f8a36", "#74b648", "#58a03e"],
  birch: ["#9ccc55", "#b2d863", "#8cc04f"],
  maple: ["#e8913f", "#da6a3a", "#efb94c", "#cf5a3c", "#eea64c"],
};
const NEEDLES = ["#2f6e4c", "#3a7e55", "#285f45", "#357550"];
const BARK = { oak: ["#7a5a3c", "#6b4e33"], birch: ["#efeadf", "#e6e0d2"], pine: ["#5e4430", "#6a4b33"], maple: ["#6f5038", "#7b5a3e"] };

/** Hand-placed trees inside the district (unchanged positions) plus a dense forest on the surrounding hills. */
function treeLayout(quality: NatureProps["quality"]) {
  const trees: { x: number; z: number; s: number; kind: TreeKind; seed: number }[] = [
    [-24, -7, 1.2, 1], [-24, 3, 1, 1], [-6, -18, 1.4, 0], [5, -20, 1.2, 1], [23, -14, 1.4, 1], [25, -2, 1.15, 0], [24, 7, 1.2, 1], [6, 8, 0.9, 1], [-5, 8, 1.1, 1], [-26, 9, 1, 0], [-23, 22, 1.4, 1], [-10, 23, 1.25, 1], [4, 24, 1.4, 0], [25, 25, 1.6, 1], [-32, -18, 1.8, 1], [34, -22, 1.8, 0], [0, -32, 1.6, 1], [-18, -30, 1.8, 1], [17, -31, 1.7, 0], [-38, 1, 1.8, 0], [37, 1, 1.8, 1], [-34, 32, 1.8, 0], [37, 31, 1.9, 1],
  ].map(([x, z, s, gold], i) => ({ x, z, s, seed: i * 3.4, kind: (gold ? (i % 3 === 0 ? "birch" : "maple") : "oak") as TreeKind }));
  const random = makeRng(2024), target = quality === "high" ? 230 : 110;
  for (let tries = 0; trees.length < target && tries < 4000; tries++) {
    const x = random() * 170 - 85, z = random() * 170 - 85, edge = Math.max(Math.abs(x), Math.abs(z));
    if (edge < 30 || Math.abs(z - 14) < 6.5 || isBusy(x, z, 2) || trees.some(t => Math.hypot(t.x - x, t.z - z) < 3.4)) continue;
    const r = random();
    const kind: TreeKind = edge > 48 ? (r < 0.7 ? "pine" : r < 0.85 ? "oak" : "maple") : r < 0.32 ? "oak" : r < 0.55 ? "birch" : r < 0.75 ? "pine" : "maple";
    trees.push({ x, z, s: 1.2 + random() * 0.9, kind, seed: random() * 40 });
  }
  const trunks: Part[] = [], crowns: Part[] = [], farCrowns: Part[] = [], cones: Part[] = [];
  for (const { x, z, s, kind, seed } of trees) {
    const y = terrainHeight(x, z) - 0.05, rnd = makeRng(Math.floor(seed * 1000) + 7), ry = rnd() * 6.3;
    const bark = pick(BARK[kind], rnd());
    if (kind === "pine") {
      trunks.push({ x, y, z, sx: 0.24 * s, sy: 1.6 * s, sz: 0.24 * s, ry, color: bark });
      [[1.0, 2.0, 2.3], [2.15, 1.65, 2.0], [3.2, 1.28, 1.8], [4.15, 0.88, 1.6]].forEach(([h, r, t], i) => cones.push({
        x, y: y + h * s, z, sx: r * s, sy: t * s, sz: r * s, ry: ry + i, color: pick(NEEDLES, rnd()),
      }));
      continue;
    }
    const tall = kind === "birch";
    trunks.push({ x, y, z, sx: (tall ? 0.15 : 0.3) * s, sy: (tall ? 3.8 : 2.8) * s, sz: (tall ? 0.15 : 0.3) * s, ry, color: bark });
    const blobs = tall
      ? [[0, 4.4, 0, 1.0, 1.45], [0.45, 3.6, 0.3, 0.78, 1.2], [-0.4, 5.2, -0.2, 0.72, 1.25]]
      : [[0, 4.0, 0, 1.65, 0.86], [-1.05, 3.4, 0.35, 1.2, 0.86], [1.1, 3.5, -0.25, 1.28, 0.86], [0.25, 3.3, 1.05, 1.12, 0.86], [-0.3, 4.75, -0.45, 1.18, 0.86]];
    const cos = Math.cos(ry), sin = Math.sin(ry);
    blobs.forEach(([bx, by, bz, r, squash]) => {
      const size = r * s * (0.92 + rnd() * 0.16);
      (Math.max(Math.abs(x), Math.abs(z)) < 42 ? crowns : farCrowns).push({ x: x + (bx * cos + bz * sin) * s, y: y + by * s, z: z + (bz * cos - bx * sin) * s, sx: size, sy: size * squash, sz: size, ry: rnd() * 6.3, color: pick(CROWNS[kind], rnd()) });
    });
  }
  return { trunks, crowns, farCrowns, cones };
}

const Trees = memo(function Trees({ quality }: { quality: NatureProps["quality"] }) {
  const trunk = useDisposable(() => new CylinderGeometry(0.62, 1, 1, 8, 1).translate(0, 0.5, 0));
  const crown = useDisposable(() => blobGeometry(quality === "high" ? 3 : 2, 1.7, 0.09, 0.55));
  const farCrown = useDisposable(() => blobGeometry(2, 1.7, 0.09, 0.55));
  const cone = useDisposable(() => withColors(new ConeGeometry(1, 1, 10, 1).translate(0, 0.5, 0), (_x, y) => 0.62 + 0.45 * y));
  const barkMaterial = useDisposable(() => new MeshStandardMaterial({ roughness: 0.95 }));
  const leafMaterial = useDisposable(() => windy(new MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), "crown", "clamp((windWorld.y - 1.8) * 0.16, 0.0, 1.0)", 0.13));
  const needleMaterial = useDisposable(() => windy(new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), "needles", "clamp((windWorld.y - 1.5) * 0.1, 0.0, 1.0)", 0.08));
  const { trunks, crowns, farCrowns, cones } = useMemo(() => treeLayout(quality), [quality]);
  return <group>
    <Instances geometry={trunk} material={barkMaterial} parts={trunks} shadow />
    <Instances geometry={crown} material={leafMaterial} parts={crowns} shadow />
    <Instances geometry={farCrown} material={leafMaterial} parts={farCrowns} shadow />
    <Instances geometry={cone} material={needleMaterial} parts={cones} shadow />
  </group>;
});

/* ---------- shrubs, rocks, river life ---------- */

const SHRUBS = ["#4f9a3c", "#5fa843", "#3f8638", "#6db24a", "#7cbf52"];
const SHRUB_FLOWERS = ["#ff9ec4", "#ffffff", "#ffd54d", "#f16fa8", "#c69bff"];

const Shrubs = memo(function Shrubs({ quality }: { quality: NatureProps["quality"] }) {
  const blob = useDisposable(() => blobGeometry(2, 4.2, 0.12, 0.5));
  const bloom = useDisposable(() => new IcosahedronGeometry(1, 0));
  const rock = useDisposable(() => withColors(new DodecahedronGeometry(1, 0), (_x, y) => 0.72 + 0.32 * smooth(-1, 1, y)));
  const reed = useDisposable(tuftGeometry);
  const pad = useDisposable(() => new CircleGeometry(1, 14, 0.35, Math.PI * 2 - 0.55).rotateX(-Math.PI / 2));
  const lotus = useDisposable(blossomGeometry);
  const shrubMaterial = useDisposable(() => windy(new MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), "shrub", "clamp(position.y + 0.3, 0.0, 1.0)", 0.05));
  const bloomMaterial = useDisposable(() => windy(new MeshStandardMaterial({ roughness: 0.6, emissive: "#ffffff", emissiveIntensity: 0.05, flatShading: true }), "shrub-bloom", "1.0", 0.05));
  const rockMaterial = useDisposable(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }));
  const reedMaterial = useDisposable(() => windy(new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.9 }), "reed", "pow(clamp(position.y, 0.0, 1.0), 1.4)", 0.16, true));
  const padMaterial = useDisposable(() => new MeshStandardMaterial({ roughness: 0.55, side: DoubleSide }));
  const lotusMaterial = useDisposable(() => new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.6, emissive: "#ffffff", emissiveIntensity: 0.06 }));
  const layout = useMemo(() => {
    const random = makeRng(31337);
    const shrubs: Part[] = [], blooms: Part[] = [], rocks: Part[] = [], reeds: Part[] = [], pads: Part[] = [], lotuses: Part[] = [];
    const anchors: V2[] = [[-17.6, -12.2], [-17.4, -8.2], [-6.5, -12.6], [-6.6, -7.9], [6.4, -12.3], [6.6, -8.2], [17.5, -12.4], [17.6, -8], [-9.5, -14.2], [9.5, -14.3], [-14.4, -14.3], [14.5, -14.2]];
    const total = quality === "high" ? 150 : 80;
    for (let tries = 0; anchors.length < total && tries < 3000; tries++) {
      const x = random() * 100 - 50, z = random() * 100 - 50, edge = Math.max(Math.abs(x), Math.abs(z));
      if (edge < 20 || isBusy(x, z, 1.1) || nearSpot(x, z, 2.6) || Math.abs(z - 14) < 5) continue;
      anchors.push([x, z]);
    }
    for (const [x, z] of anchors) {
      const s = 0.7 + random() * 0.65, y = terrainHeight(x, z) + 0.2 * s;
      shrubs.push({ x, y, z, sx: s * (1 + random() * 0.4), sy: s * 0.78, sz: s, ry: random() * 6.3, color: pick(SHRUBS, random()) });
      if (random() < 0.45) {
        const color = pick(SHRUB_FLOWERS, random());
        for (let k = 0; k < 9; k++) {
          const a = random() * Math.PI * 2, e = 0.15 + random() * 0.9;
          const dx = Math.cos(a) * Math.cos(e), dy = Math.sin(e), dz = Math.sin(a) * Math.cos(e);
          blooms.push({ x: x + dx * s * 1.05, y: y + dy * s * 0.8, z: z + dz * s * 1.05, sx: 0.075, sy: 0.075, sz: 0.075, ry: random() * 6, color });
        }
      }
    }
    for (let tries = 0, n = 0; n < 46 && tries < 900; tries++) {
      const x = random() * 110 - 55, z = random() * 110 - 55;
      if (Math.max(Math.abs(x), Math.abs(z)) < 24 || isBusy(x, z, 0.8) || nearSpot(x, z, 2.4) || Math.abs(z - 14) < 4) continue;
      n++;
      const s = 0.35 + random() * 0.9, y = terrainHeight(x, z) + 0.12 * s;
      rocks.push({ x, y, z, sx: s * 1.3, sy: s * 0.75, sz: s, rx: random(), ry: random() * 6, color: random() < 0.4 ? "#a3ad8b" : pick(["#b8b6aa", "#a7a69b", "#c4c0b1"], random()) });
    }
    // Reeds and lilies in the canal, clear of the bridge.
    for (let x = -60; x < 60; x += 0.55 + random() * 0.5) {
      if (Math.abs(x - 16) < 3.6) continue;
      for (const bank of [11.85, 16.15]) if (random() < 0.62) {
        const z = bank + (random() - 0.5) * 0.45 + (bank < 14 ? 0.15 : -0.15);
        reeds.push({ x: x + random() * 0.3, y: -0.25, z, sx: 1, sy: 0.9 + random() * 0.8, sz: 1, ry: random() * 6.3, color: pick(["#7fa64a", "#8fb357", "#6c9a45", "#a3b85c"], random()) });
      }
      if (random() < 0.3) {
        const z = 12.5 + random() * 3, s = 0.28 + random() * 0.3;
        pads.push({ x, y: -0.135, z, sx: s, sy: 1, sz: s, ry: random() * 6.3, color: pick(["#4c9a46", "#5fae52", "#3f8a42"], random()) });
        if (random() < 0.35) lotuses.push({ x, y: -0.12, z, sx: 2.1, sy: 2.4, sz: 2.1, ry: random() * 6, color: pick(["#ffb3d1", "#fff4fb", "#ff86b6"], random()) });
      }
    }
    return { shrubs, blooms, rocks, reeds, pads, lotuses };
  }, [quality]);
  return <group>
    <Instances geometry={blob} material={shrubMaterial} parts={layout.shrubs} shadow />
    <Instances geometry={bloom} material={bloomMaterial} parts={layout.blooms} />
    <Instances geometry={rock} material={rockMaterial} parts={layout.rocks} shadow />
    <Instances geometry={reed} material={reedMaterial} parts={layout.reeds} />
    <Instances geometry={pad} material={padMaterial} parts={layout.pads} receive={false} />
    <Instances geometry={lotus} material={lotusMaterial} parts={layout.lotuses} receive={false} />
  </group>;
});

/* ---------- life & sky ---------- */

const BUTTERFLIES = ["#ff9f3a", "#6fb6ff", "#ffe066", "#ffffff", "#ff7eb6", "#b48cff"];

function Butterflies({ storm }: { storm: number }) {
  const mesh = useRef<InstancedMesh>(null);
  const geometry = useDisposable(wingGeometry);
  const material = useDisposable(() => new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.6, emissive: "#ffffff", emissiveIntensity: 0.12 }));
  const flock = useMemo(() => {
    const random = makeRng(77), list: { cx: number; cz: number; r: number; phase: number; speed: number; color: string }[] = [];
    for (let tries = 0; list.length < 26 && tries < 500; tries++) {
      const cx = random() * 56 - 28, cz = random() * 56 - 28;
      if (isBusy(cx, cz, 0.5)) continue;
      list.push({ cx, cz, r: 1.2 + random() * 2.4, phase: random() * 20, speed: 0.35 + random() * 0.4, color: pick(BUTTERFLIES, random()) });
    }
    return list;
  }, []);
  useLayoutEffect(() => {
    flock.forEach((b, i) => { mesh.current?.setColorAt(i * 2, tint.set(b.color)); mesh.current?.setColorAt(i * 2 + 1, tint.set(b.color)); });
    if (mesh.current?.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [flock]);
  useFrame(({ clock }) => {
    if (!mesh.current) return;
    mesh.current.visible = storm < 0.25;
    if (!mesh.current.visible) return;
    const t = clock.elapsedTime;
    flock.forEach((b, i) => {
      const u = t * b.speed + b.phase;
      const x = b.cx + Math.sin(u) * b.r, z = b.cz + Math.sin(u * 1.37 + 1) * b.r * 0.8;
      const heading = Math.atan2(Math.cos(u) * b.r, Math.cos(u * 1.37 + 1) * b.r * 1.1);
      const y = 0.75 + Math.sin(u * 2.3) * 0.3 + Math.abs(Math.sin(t * 7 + b.phase)) * 0.08;
      const flap = Math.sin(t * 15 + b.phase * 3) * 0.95 + 0.25;
      [1, -1].forEach((side, w) => {
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, heading, side * flap, "YZX");
        dummy.scale.set(side * 0.13, 0.13, 0.13);
        dummy.updateMatrix();
        mesh.current!.setMatrixAt(i * 2 + w, dummy.matrix);
      });
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} args={[geometry, material, flock.length * 2]} frustumCulled={false} />;
}

function Clouds({ storm, reducedMotion }: { storm: number; reducedMotion: boolean }) {
  const group = useRef<Group>(null);
  const geometry = useDisposable(() => blobGeometry(2, 9.1, 0.07, 0.86));
  const material = useDisposable(() => new MeshStandardMaterial({ vertexColors: true, roughness: 1, fog: false, emissive: "#eef4ff", emissiveIntensity: 0.7 }));
  const parts = useMemo(() => {
    const random = makeRng(404), list: Part[] = [];
    for (let c = 0; c < 18; c++) {
      const a = c / 18 * Math.PI * 2 + random() * 0.3, d = 100 + random() * 55, y = 30 + random() * 18;
      const cx = Math.cos(a) * d, cz = Math.sin(a) * d, size = 5 + random() * 5;
      for (let k = 0; k < 6; k++) {
        const s = size * (0.55 + random() * 0.6);
        list.push({ x: cx + (k - 2.5) * size * 0.75 + random() * 2, y: y + random() * size * 0.35, z: cz + (random() - 0.5) * size, sx: s * 1.25, sy: s * 0.7, sz: s, ry: random() * 6, color: "#ffffff" });
      }
    }
    return list;
  }, []);
  useStormTint(group, "#ffffff", "#6c7686", 1, 0.7);
  useFrame((_, dt) => {
    if (!group.current) return;
    if (!reducedMotion) group.current.rotation.y += dt * 0.004;
    group.current.children.forEach(child => { child.userData.storm = storm; });
  });
  return <group ref={group}><Instances geometry={geometry} material={material} parts={parts} receive={false} /></group>;
}

function Mountains({ storm }: { storm: number }) {
  const geometry = useDisposable(() => blobGeometry(3, 2.3, 0.05, 0.7));
  const material = useDisposable(() => new MeshStandardMaterial({ vertexColors: true, roughness: 1, fog: false }));
  const group = useRef<Group>(null);
  const parts = useMemo(() => {
    const random = makeRng(8080), list: Part[] = [];
    for (let i = 0; i < 26; i++) {
      const a = i / 26 * Math.PI * 2 + random() * 0.1, d = 175 + random() * 45, far = (d - 175) / 45;
      list.push({ x: Math.cos(a) * d, y: -10, z: Math.sin(a) * d, sx: 42 + random() * 26, sy: 30 + random() * 26, sz: 34, ry: -a,
        color: new Color("#6f9f86").lerp(new Color("#a6c3c9"), 0.35 + far * 0.5).getStyle() });
    }
    return list;
  }, []);
  useStormTint(group, "#ffffff", "#5d6a73", 0.8);
  useFrame(() => group.current?.children.forEach(child => { child.userData.storm = storm; }));
  return <group ref={group}><Instances geometry={geometry} material={material} parts={parts} receive={false} /></group>;
}

function WindClock({ storm, reducedMotion }: { storm: number; reducedMotion: boolean }) {
  useFrame((_, dt) => {
    if (!reducedMotion) wind.uTime.value += Math.min(dt, 0.1);
    wind.uWind.value += (1 + storm * 2.4 - wind.uWind.value) * Math.min(1, dt * 1.5);
  });
  return null;
}

const Nature = memo(function Nature({ storm, reducedMotion, quality }: NatureProps) {
  return <group>
    <WindClock storm={storm} reducedMotion={reducedMotion} />
    <Terrain width={300} z0={-150} z1={11.5} />
    <Terrain width={300} z0={16.5} z1={150} />
    <Meadow quality={quality} />
    <Trees quality={quality} />
    <Shrubs quality={quality} />
    {!reducedMotion && <Butterflies storm={storm} />}
    <Clouds storm={storm} reducedMotion={reducedMotion} />
    <Mountains storm={storm} />
  </group>;
});

export default Nature;
