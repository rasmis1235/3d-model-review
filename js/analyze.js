import * as THREE from 'three';
import { sanitize } from './fbxmeta.js';

// Turns a loaded three.js scene into plain facts (all lengths in metres).
export function collectFacts(loaded, { fileName, fileSize, lightmapRes, paddingPx, uv0Overlap = false }) {
  const { scene, format, meta } = loaded;
  const usf = format === 'fbx' ? (meta?.unitScaleFactor ?? scene.userData.unitScaleFactor ?? 1) : 100;
  const mpu = usf / 100; // metres per world unit

  // map sanitized names back to the names written in the file
  const rawNames = new Map();
  if (meta) for (const m of meta.models) rawNames.set(sanitize(m.name), m.name);

  const meshes = [];
  const empties = [];
  const bones = new Set();
  scene.updateMatrixWorld(true);

  scene.traverse((o) => {
    const name = rawNames.get(o.name) ?? o.name;
    if (o.isBone) { bones.add(rawNames.get(o.name) ?? o.name); return; }
    if (o.isMesh) {
      meshes.push(describeMesh(o, name, mpu, lightmapRes, paddingPx, uv0Overlap));
    } else if (o !== scene && !o.isLight && !o.isCamera && name) { // unnamed = the loader's own group
      const ws = new THREE.Vector3(); o.getWorldScale(ws);
      const rs = new THREE.Vector3(); scene.getWorldScale(rs);
      empties.push({ name, position: worldPos(o, mpu), scale: ws.x / rs.x, obj: o });
    }
  });

  const render = meshes.filter((m) => m.role === 'render');
  const collision = meshes.filter((m) => m.role === 'collision');

  const lods = {};
  for (const m of render) {
    const L = (lods[m.lod] ??= { tris: 0, meshes: [], bbox: new THREE.Box3(), materials: new Set() });
    L.tris += m.tris;
    L.meshes.push(m);
    L.bbox.union(m.bbox);
    m.materials.forEach((mat) => L.materials.add(mat.name));
  }

  const lod0 = lods[0];
  const footprint = lod0 ? footprintArea(lod0.meshes) : 0;


  return {
    fileName, fileSize, format, meta, usf, mpu,
    loaderWarnings: loaded.warnings,
    requestedTextures: loaded.requested,
    missingTextures: loaded.missing,
    meshes, render, collision, empties,
    boneCount: bones.size,
    boneNames: [...bones],
    lods,
    footprint,
    bbox: lod0 ? lod0.bbox : new THREE.Box3(),
  };
}

function worldPos(o, mpu) {
  const v = new THREE.Vector3();
  o.getWorldPosition(v);
  return v.multiplyScalar(mpu);
}

function describeMesh(o, name, mpu, lightmapRes, paddingPx, uv0Overlap) {
  const g = o.geometry;
  const pos = g.attributes.position;
  const triCount = g.index ? g.index.count / 3 : pos.count / 3;
  const isCollision = /^(U(CX|BX|SP|CP)|COL|COLLISION)_/i.test(name) || /[_.-](col|collider|collision)(_?\d+)?$/i.test(name);
  const lodMatch = name.match(/_LOD(\d+)$/i);
  const lod = lodMatch ? +lodMatch[1] : 0;
  const group = name.replace(/_LOD\d+$/i, '');

  const world = worldPositions(o, mpu);
  const bbox = new THREE.Box3();
  for (let i = 0; i < world.length; i += 3) bbox.expandByPoint(new THREE.Vector3(world[i], world[i + 1], world[i + 2]));

  const mats = (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean);
  const materials = mats.map(describeMaterial);
  // count only slots actually used by geometry groups
  let usedSlots = mats.length;
  if (Array.isArray(o.material) && g.groups.length) {
    usedSlots = new Set(g.groups.filter((gr) => gr.count > 0).map((gr) => gr.materialIndex)).size;
  }

  const desc = {
    obj: o,
    name,
    role: isCollision ? 'collision' : 'render',
    lod, group,
    tris: Math.round(triCount),
    bbox,
    size: bbox.getSize(new THREE.Vector3()),
    materials,
    usedSlots,
    hasUV0: !!g.attributes.uv,
    hasUV1: !!g.attributes.uv1,
    skinned: !!o.isSkinnedMesh,
    skinBones: o.isSkinnedMesh ? o.skeleton.bones.length : 0,
    extraInfluences: !!g.attributes.skinIndex1,
  };
  desc.geo = analyzeTopology(world, g.index, triCount, isCollision);
  if (!isCollision) desc.uv1 = desc.hasUV1 ? analyzeUV(g, 'uv1', lightmapRes, paddingPx) : null;
  if (!isCollision && uv0Overlap && desc.hasUV0) desc.uv0 = analyzeUV(g, 'uv', 256, 0);
  desc.uvChannels = Object.keys(g.attributes).filter((k) => /^uv\d*$/.test(k)).length;
  if (!isCollision && desc.hasUV0) desc.texel = texelAreas(g, world);
  // transforms: world scale relative to the file root (FBX axis fix is a rotation only)
  const ws = new THREE.Vector3(); o.getWorldScale(ws);
  const root = rootOf(o); const rs = new THREE.Vector3(); root.getWorldScale(rs);
  desc.scale = { x: ws.x / rs.x, y: ws.y / rs.y, z: ws.z / rs.z };
  // a left-handed file axis system flips every mesh: only count flips of the object itself
  let axisFlip = false; for (let p = o.parent; p; p = p.parent) if (p.userData?.axisMirrored) axisFlip = true;
  desc.mirrored = (o.matrixWorld.determinant() < 0) !== axisFlip;
  desc.world = world;
  return desc;
}

function describeMaterial(m) {
  const c = m.color ? m.color.clone() : new THREE.Color(1, 1, 1);
  const hsl = {}; c.getHSL(hsl);
  return {
    name: m.name || '(unnamed)',
    color: '#' + c.getHexString(),
    lum: 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b,
    sat: hsl.s,
    roughness: m.roughness ?? null,
    metalness: m.metalness ?? null,
    shininess: m.shininess ?? null,
    transparent: !!m.transparent || (m.opacity ?? 1) < 1 || m.transmission > 0,
    masked: (m.alphaTest ?? 0) > 0,
    opacity: m.opacity ?? 1,
    hasMap: !!m.map,
    hasNormal: !!m.normalMap,
    mapImage: m.map?.image || null,
    roughnessMapImage: m.roughnessMap?.image || null,
  };
}

function worldPositions(o, mpu) {
  const pos = o.geometry.attributes.position;
  const out = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const mw = o.matrixWorld;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mw).multiplyScalar(mpu);
    out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
  }
  return out;
}

// ---------- topology ----------
function analyzeTopology(world, index, triCount, isCollision) {
  const vCount = world.length / 3;
  // weld by position (0.1 mm)
  const keyMap = new Map();
  const weld = new Int32Array(vCount);
  const P = [];
  for (let i = 0; i < vCount; i++) {
    const k = Math.round(world[i * 3] * 1e4) + ',' + Math.round(world[i * 3 + 1] * 1e4) + ',' + Math.round(world[i * 3 + 2] * 1e4);
    let id = keyMap.get(k);
    if (id === undefined) { id = P.length / 3; keyMap.set(k, id); P.push(world[i * 3], world[i * 3 + 1], world[i * 3 + 2]); }
    weld[i] = id;
  }
  const n = P.length / 3;
  const idx = (t, c) => (index ? index.getX(t * 3 + c) : t * 3 + c);

  const parent = new Int32Array(n); for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };

  const edges = new Map();
  const faceSet = new Set();
  const faces = [];
  let zeroArea = 0, duplicate = 0;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const a = weld[idx(t, 0)], b = weld[idx(t, 1)], c = weld[idx(t, 2)];
    if (a === b || b === c || a === c) { zeroArea++; continue; }
    e1.set(P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]);
    e2.set(P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]);
    if (e1.cross(e2).length() * 0.5 < 1e-8) { zeroArea++; continue; }
    const sk = [a, b, c].sort((x, y) => x - y).join(',');
    if (faceSet.has(sk)) { duplicate++; continue; }
    faceSet.add(sk);
    faces.push(a, b, c);
    union(a, b); union(b, c);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const k = u < v ? u * n + v : v * n + u;
      const e = edges.get(k);
      const dir = u < v ? 1 : -1;
      if (e) { e.count++; e.dir += dir; } else edges.set(k, { count: 1, dir });
    }
  }

  let nonManifold = 0, boundary = 0, inconsistent = 0;
  const openRoots = new Set();
  for (const [k, e] of edges) {
    if (e.count > 2) nonManifold++;
    else if (e.count === 1) { boundary++; openRoots.add(find(Math.floor(k / n))); }
    else if (e.count === 2 && e.dir !== 0) inconsistent++;
  }

  // components: face count, volume, size
  const comps = new Map();
  for (let f = 0; f < faces.length; f += 3) {
    const a = faces[f], b = faces[f + 1], c = faces[f + 2];
    const r = find(a);
    let C = comps.get(r);
    if (!C) { C = { faces: 0, vol: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }; comps.set(r, C); }
    C.faces++;
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2];
    const cx = P[c * 3], cy = P[c * 3 + 1], cz = P[c * 3 + 2];
    C.vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    for (const [x, y, z] of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]) {
      if (x < C.min[0]) C.min[0] = x; if (y < C.min[1]) C.min[1] = y; if (z < C.min[2]) C.min[2] = z;
      if (x > C.max[0]) C.max[0] = x; if (y > C.max[1]) C.max[1] = y; if (z > C.max[2]) C.max[2] = z;
    }
  }
  let closed = 0, inward = 0, tiny = 0;
  for (const [r, C] of comps) {
    const diag = Math.hypot(C.max[0] - C.min[0], C.max[1] - C.min[1], C.max[2] - C.min[2]);
    if (C.faces <= 4 && diag < 0.05) tiny++;
    if (!openRoots.has(r)) {
      closed++;
      if (C.vol < -1e-9) inward++;
    }
  }

  let minY = Infinity, below = 0;
  for (let i = 0; i < n; i++) {
    const y = P[i * 3 + 1];
    if (y < minY) minY = y;
    if (y < -0.02) below++;
  }

  return {
    vertices: n, faces: faces.length / 3, zeroArea, duplicate, nonManifold, boundary, inconsistent,
    components: comps.size, closed, inward, tiny, minY, belowGroundVerts: below,
    convexError: isCollision ? convexity(P, faces) : null,
  };
}

// max distance (m) any vertex sits outside any face plane of the hull
function convexity(P, faces) {
  if ((faces.length / 3) * (P.length / 3) > 2e7) return null; // too big to be a hull
  let worst = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nrm = new THREE.Vector3(), p = new THREE.Vector3();
  const n = P.length / 3;
  for (let f = 0; f < faces.length; f += 3) {
    a.fromArray(P, faces[f] * 3); b.fromArray(P, faces[f + 1] * 3); c.fromArray(P, faces[f + 2] * 3);
    nrm.subVectors(b, a).cross(c.clone().sub(a)).normalize();
    for (let i = 0; i < n; i++) {
      p.fromArray(P, i * 3);
      const d = p.sub(a).dot(nrm);
      if (d > worst) worst = d;
    }
  }
  // a hull with inward normals reports a big value too; check the flipped case
  let worstFlip = 0;
  for (let f = 0; f < faces.length; f += 3) {
    a.fromArray(P, faces[f] * 3); b.fromArray(P, faces[f + 1] * 3); c.fromArray(P, faces[f + 2] * 3);
    nrm.subVectors(b, a).cross(c.clone().sub(a)).normalize();
    for (let i = 0; i < n; i++) {
      p.fromArray(P, i * 3);
      const d = -p.sub(a).dot(nrm);
      if (d > worstFlip) worstFlip = d;
    }
  }
  return Math.min(worst, worstFlip);
}

// ---------- UV (lightmap) ----------
export function analyzeUV(g, attr, res, paddingPx) {
  const uv = g.attributes[attr];
  const index = g.index;
  const triCount = index ? index.count / 3 : uv.count / 3;
  const idx = (t, c) => (index ? index.getX(t * 3 + c) : t * 3 + c);

  let outOfRange = 0;
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  const keyMap = new Map();
  const uid = new Int32Array(uv.count);
  const pos = g.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    if (u < -0.001 || u > 1.001 || v < -0.001 || v > 1.001) outOfRange++;
    if (u < minU) minU = u; if (u > maxU) maxU = u; if (v < minV) minV = v; if (v > maxV) maxV = v;
    // an island vertex = same UV AND same 3D position (stacked islands share UVs but not positions)
    const k = Math.round(u * 1e5) + ',' + Math.round(v * 1e5) + '|' + Math.round(pos.getX(i) * 1e3) + ',' + Math.round(pos.getY(i) * 1e3) + ',' + Math.round(pos.getZ(i) * 1e3);
    let id = keyMap.get(k); if (id === undefined) { id = keyMap.size; keyMap.set(k, id); }
    uid[i] = id;
  }
  const parent = new Int32Array(keyMap.size); for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < triCount; t++) {
    const a = find(uid[idx(t, 0)]), b = find(uid[idx(t, 1)]), c = find(uid[idx(t, 2)]);
    if (a !== b) parent[a] = b;
    const b2 = find(b); if (c !== b2) parent[c] = b2;
  }
  const islandOf = new Map();
  const island = (t) => { const r = find(uid[idx(t, 0)]); let id = islandOf.get(r); if (id === undefined) { id = islandOf.size; islandOf.set(r, id); } return id; };

  const owner = new Int32Array(res * res).fill(-1);
  const wind = new Int8Array(res * res);
  const overlap = new Uint8Array(res * res);
  let degenerate = 0, tiling = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = idx(t, 0), i1 = idx(t, 1), i2 = idx(t, 2);
    const x0 = uv.getX(i0) * res, y0 = uv.getY(i0) * res;
    const x1 = uv.getX(i1) * res, y1 = uv.getY(i1) * res;
    const x2 = uv.getX(i2) * res, y2 = uv.getY(i2) * res;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) { degenerate++; continue; }
    const s = area > 0 ? 1 : -1;
    // tiling triangles (bigger than one sheet) or ones fully off the 0-1 sheet: not rasterized
    const spanX = Math.max(x0, x1, x2) - Math.min(x0, x1, x2), spanY = Math.max(y0, y1, y2) - Math.min(y0, y1, y2);
    if (spanX > res * 1.01 || spanY > res * 1.01 || Math.max(x0, x1, x2) < 0 || Math.min(x0, x1, x2) > res || Math.max(y0, y1, y2) < 0 || Math.min(y0, y1, y2) > res) { tiling++; continue; }
    const isl = island(t);
    const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxx = Math.min(res - 1, Math.ceil(Math.max(x0, x1, x2)));
    const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxy = Math.min(res - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let py = miny; py <= maxy; py++) {
      const cy = py + 0.5;
      for (let px = minx; px <= maxx; px++) {
        const cx = px + 0.5;
        const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) * s;
        const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) * s;
        const w2 = ((x0 - cx) * (y1 - cy) - (x1 - cx) * (y0 - cy)) * s;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const p = py * res + px;
        if (owner[p] === -1) { owner[p] = isl; wind[p] = s; }
        else if (owner[p] !== isl || wind[p] !== s) overlap[p] = 1;
      }
    }
  }

  let covered = 0, overlapPx = 0;
  for (let p = 0; p < owner.length; p++) { if (owner[p] !== -1) covered++; if (overlap[p]) overlapPx++; }

  // padding: another island closer than paddingPx
  const tooClose = new Uint8Array(res * res);
  const badIslands = new Set();
  const r = paddingPx;
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const o = owner[y * res + x];
    if (o === -1) continue;
    for (let dy = -r; dy <= r; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= res) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= res) continue;
        const o2 = owner[yy * res + xx];
        if (o2 !== -1 && o2 !== o) { tooClose[y * res + x] = 1; badIslands.add(o); }
      }
    }
  }
  let paddingPxCount = 0; for (const v of tooClose) paddingPxCount += v;

  return {
    res, islands: islandOf.size, outOfRange, degenerate, tiling,
    bounds: { minU, minV, maxU, maxV },
    coverage: covered / (res * res),
    overlapPx, overlapPct: covered ? overlapPx / covered : 0,
    paddingIslands: badIslands.size, paddingPx: paddingPxCount,
    owner, overlap, tooClose,
  };
}

// ---------- footprint ----------
function footprintArea(meshes) {
  const box = new THREE.Box3();
  meshes.forEach((m) => box.union(m.bbox));
  const sx = box.max.x - box.min.x, sz = box.max.z - box.min.z;
  if (!isFinite(sx) || sx <= 0 || sz <= 0) return 0;
  const cell = Math.max(0.1, Math.max(sx, sz) / 800);
  const W = Math.ceil(sx / cell) + 1, H = Math.ceil(sz / cell) + 1;
  const grid = new Uint8Array(W * H);
  const gx = (x) => (x - box.min.x) / cell, gz = (z) => (z - box.min.z) / cell;
  for (const m of meshes) {
    const w = m.world;
    const g = m.obj.geometry;
    const tri = g.index ? g.index.count / 3 : w.length / 9;
    const id = (t, c) => (g.index ? g.index.getX(t * 3 + c) : t * 3 + c);
    for (let t = 0; t < tri; t++) {
      const a = id(t, 0), b = id(t, 1), c = id(t, 2);
      const x0 = gx(w[a * 3]), y0 = gz(w[a * 3 + 2]);
      const x1 = gx(w[b * 3]), y1 = gz(w[b * 3 + 2]);
      const x2 = gx(w[c * 3]), y2 = gz(w[c * 3 + 2]);
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(area) < 1e-6) continue;
      const s = area > 0 ? 1 : -1;
      const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxx = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxy = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let py = miny; py <= maxy; py++) for (let px = minx; px <= maxx; px++) {
        const cx = px + 0.5, cy = py + 0.5;
        if (((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) * s < 0) continue;
        if (((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) * s < 0) continue;
        if (((x0 - cx) * (y1 - cy) - (x1 - cx) * (y0 - cy)) * s < 0) continue;
        grid[py * W + px] = 1;
      }
    }
  }
  let n = 0; for (const v of grid) n += v;
  return n * cell * cell;
}

function rootOf(o) { while (o.parent && o.parent.parent) o = o.parent; return o.parent || o; }

// UV0 area (0-1 units) and surface area (cm²) for texel density
function texelAreas(g, world) {
  const uv = g.attributes.uv, index = g.index;
  const tri = index ? index.count / 3 : uv.count / 3;
  const id = (t, c) => (index ? index.getX(t * 3 + c) : t * 3 + c);
  let uvArea = 0, cm2 = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < tri; t++) {
    const i0 = id(t, 0), i1 = id(t, 1), i2 = id(t, 2);
    uvArea += Math.abs((uv.getX(i1) - uv.getX(i0)) * (uv.getY(i2) - uv.getY(i0)) - (uv.getX(i2) - uv.getX(i0)) * (uv.getY(i1) - uv.getY(i0))) / 2;
    a.fromArray(world, i0 * 3); b.fromArray(world, i1 * 3); c.fromArray(world, i2 * 3);
    cm2 += b.sub(a).cross(c.sub(a)).length() / 2 * 10000;
  }
  return { uvArea, cm2 };
}