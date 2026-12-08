// Self-test: builds synthetic assets that follow every rule, checks they pass,
// then breaks one thing at a time and checks the right rule fails.
// Run in the browser console on the site:  (await import('./tests/selftest.js')).run()
import * as THREE from 'three';
import { collectFacts } from '../js/analyze.js';
import { runRules, summarize } from '../js/rules.js';
import { buildBudget, FIXED, typesForSize } from '../js/presets.js';
import { analyzeTexture, classifyImages } from '../js/textures.js';
import { axisMatrix } from '../js/loader.js';

// Box asset with a clean non-overlapping UV layout (3x2 grid of faces).
function box(name, seg, dims, uvMode) {
  const g = new THREE.BoxGeometry(...dims, ...seg);
  g.translate(0, dims[1] / 2, 0);
  const uv = g.attributes.uv, lay = uv.clone();
  for (let face = 0; face < 6; face++) {
    const idx = new Set();
    for (let i = g.groups[face].start; i < g.groups[face].start + g.groups[face].count; i++) idx.add(g.index.getX(i));
    const col = face % 3, row = Math.floor(face / 3);
    for (const i of idx) lay.setXY(i, col / 3 + 0.0167 + uv.getX(i) * 0.3, row / 2 + 0.025 + uv.getY(i) * 0.45);
  }
  if (uvMode.uv0Unique) g.setAttribute('uv', lay.clone());
  if (uvMode.uv1) g.setAttribute('uv1', lay);
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name: uvMode.mat, color: 0x999999 }));
  mesh.name = name;
  return mesh;
}

function scene(o) {
  const s = new THREE.Group();
  const uvMode = { uv0Unique: o.uv0Unique, uv1: o.uv1, mat: o.mat };
  s.add(box(o.prefix + '_LOD0', [10, 4, 5], o.dims, uvMode));            // 440 tris
  s.add(box(o.prefix + '_LOD1', [7, 3, 3], o.dims, uvMode));             // 204 tris
  if (!o.dropLod2) s.add(box(o.prefix + '_LOD2', [4, 2, 2], o.dims, uvMode)); // 80 tris
  if (o.overlapUV1) s.children[0].geometry.setAttribute('uv1', new THREE.BoxGeometry(...o.dims, 10, 4, 5).attributes.uv.clone());
  if (o.offPivot) s.children.forEach((c) => c.geometry.translate(o.dims[0] * 0.4, 0, 0));
  if (o.defaultName) s.children[0].name = 'Cube.001';
  if (o.rename0) s.children[0].name = o.rename0;
  if (o.frontPivot) s.children.forEach((c) => c.geometry.translate(0, 0, o.dims[2] / 2));
  if (!o.noCollision) {
    const hb = new THREE.BoxGeometry(...o.dims).translate(o.offPivot ? o.dims[0] * 0.4 : 0, o.dims[1] / 2, o.frontPivot ? o.dims[2] / 2 : 0);
    const hull = new THREE.Mesh(hb, new THREE.MeshBasicMaterial());
    hull.name = o.collisionName;
    s.add(hull);
  }
  if (o.openHull) { const h = s.children.find((c) => /^(UCX|COL)_/.test(c.name)); const g = h.geometry; g.setIndex([...g.index.array].slice(0, g.index.count - 6)); }
  if (o.anchor) {
    // everything parented to an empty, like a pivot locator
    const a = new THREE.Group(); a.name = 'PIVOT_Front';
    a.scale.setScalar(o.anchorScale || 1);
    [...s.children].forEach((c) => a.add(c));
    s.add(a);
  }
  s.updateMatrixWorld(true);
  return s;
}

// --- minimal PNG encoder (RGB or RGBA) ---
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc(bytes) { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); dv.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
  return out;
}
async function png(w, h, pixel, alpha = false) {
  const ch = alpha ? 4 : 3;
  const raw = new Uint8Array((w * ch + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = pixel(x, y); for (let k = 0; k < ch; k++) raw[y * (w * ch + 1) + 1 + x * ch + k] = p[k] ?? 255; }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2;
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array())], { type: 'image/png' });
}
const noise = (x, y, s = 0) => (Math.sin(x * 12.9898 + y * 78.233 + s) * 43758.5453) % 1;
const S = 256;
const mapsPx = {
  BC: (x, y) => [120 + 60 * Math.abs(noise(x, y)), 110, 100],
  grey: (x, y) => { const v = 60 + 150 * Math.abs(noise(x, y, 7)); return [v, v, v]; },
  flatN: () => [128, 128, 255],
  N: (x, y) => [128 + 20 * noise(x, y, 1), 128 + 20 * noise(x, y, 2), 250],
  ORM: (flatAO) => (x, y) => [flatAO ? 255 : 200 + 50 * Math.abs(noise(x, y, 3)), 150 + 60 * Math.abs(noise(x, y, 4)), 0],
  R: (x, y) => { const v = 150 + 60 * Math.abs(noise(x, y, 4)); return [v, v, v]; },
  M: () => [0, 0, 0],
};

async function textures(set, o) {
  const files = [];
  const bc = await png(S, S, mapsPx.BC, !!o.rgbaBC);
  const n = await png(S, S, o.flatN ? mapsPx.flatN : mapsPx.N);
  if (set === 'orm') {
    const slot = (i) => (o.numbered ? `Test_${i}` : 'Test_Exterior');
    files.push(new File([bc], `T_${slot(1)}_BC.png`), new File([n], o.jpegNormal ? `T_${slot(2)}_N.jpg` : `T_${slot(2)}_N.png`), new File([await png(S, S, o.ormGrey ? mapsPx.grey : mapsPx.ORM(o.flatAO))], `T_${slot(3)}_ORM.png`));
  } else {
    files.push(new File([bc], 'Test_BaseColor.png'), new File([n], 'Test_Normal.png'), new File([await png(S, S, mapsPx.R)], 'Test_Roughness.png'), new File([await png(S, S, mapsPx.M)], 'Test_Metallic.png'));
  }
  return files;
}

const SETUPS = {
  // Unreal, building, baked lighting, cm
  unreal: {
    engine: 'unreal', category: 'buildingSmall', usf: 1, texSet: 'orm', normal: 'directx', lighting: 'baked',
    scene: { prefix: 'SM_Test', dims: [2000, 800, 1000], uv1: true, uv0Unique: false, mat: 'M_Test_Exterior', collisionName: 'UCX_SM_Test_01' },
    file: 'SM_Test.fbx', naming: true, maxPartM: 30, exteriorOnly: true,
  },
  // Unity, medium prop, dynamic lighting, metres
  unity: {
    engine: 'unity', category: 'propMedium', usf: 100, texSet: 'separate', normal: 'opengl', lighting: 'dynamic',
    scene: { prefix: 'Test', dims: [2, 1, 1], uv1: false, uv0Unique: true, mat: 'Test_Wood', collisionName: 'COL_Test' },
    file: 'Test.fbx', naming: false,
  },
};

async function review(setupKey, change = {}) {
  const su = SETUPS[setupKey];
  const s = scene({ ...su.scene, ...change });
  const usf = change.usf || su.usf;
  const models = [];
  if (change.anchor) {
    const sc = change.anchorScale || 1;
    models.push({ name: 'PIVOT_Front', type: 'Null', parent: null, s: [sc, sc, sc] });
    s.children[0].children.forEach((c) => models.push({ name: c.name, type: 'Mesh', parent: 'PIVOT_Front', s: [1, 1, 1] }));
  }
  const loaded = { scene: s, format: 'fbx', warnings: [], requested: [], missing: [], meta: { binary: true, version: 7400, unitScaleFactor: usf, upAxis: 1, models, materials: [], textures: [], embeddedMedia: 0, embeddedNames: [], parseError: null } };
  const fileName = change.fileName || su.file;
  const facts = collectFacts(loaded, { fileName, fileSize: 50000, lightmapRes: 256, paddingPx: FIXED.uvPaddingPx, uv0Overlap: true });
  const files = await textures(su.texSet, change);
  const images = classifyImages(files);
  const tex = await Promise.all(images.textures.map(analyzeTexture));
  const budget = buildBudget(su.category, 'mobile');
  const req = { lods: 3, lighting: su.lighting, pivot: 'bottomCentre', texSet: su.texSet, normal: su.normal, collision: true, naming: su.naming, screenshots: false, licence: false, maxPartM: su.maxPartM || 0, texelDensity: 0, sockets: '', skeleton: 'any', exteriorOnly: !!su.exteriorOnly, pivotEmpty: '', ...(change.req || {}) };
  const form = { assetName: 'Test', platform: change.platform || 'mobile', engine: su.engine, normalConvention: su.normal, lightmapRes: 256, paddingPx: 2, brief: change.brief || {} };
  const results = runRules(facts, tex, images, budget, req, form);
  return { results, summary: summarize(results) };
}

export async function run() {
  const report = [];
  const expect = (label, ok, extra = '') => report.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  — ' + extra : ''}`);
  const bad = (r) => r.results.filter((x) => x.status === 'fail' || x.status === 'warn').map((x) => `${x.id}:${x.status}:${x.detail}`);
  const is = (r, id, st = 'fail') => r.results.some((x) => x.id === id && x.status === st);

  for (const key of Object.keys(SETUPS)) {
    const good = await review(key);
    expect(`${key}: clean asset → all rules passed`, good.summary.verdict === 'pass', bad(good).join(' | '));
  }
  const cases = [
    ['unreal', 'missing LOD2 → B1', { dropLod2: true }, 'B1'],
    ['unreal', 'overlapping lightmap UV → U4', { overlapUV1: true }, 'U4'],
    ['unreal', 'no collision → C1', { noCollision: true }, 'C1'],
    ['unreal', 'flat white AO → T8', { flatAO: true }, 'T8'],
    ['unreal', 'RGBA base colour → T7 warn', { rgbaBC: true }, 'T7', 'warn'],
    ['unreal', 'JPEG normal map → T4', { jpegNormal: true }, 'T4'],
    ['unreal', '"Wooden Crate 1.fbx" with good mesh names → F2 warn', { fileName: 'Wooden Crate 1.fbx' }, 'F2', 'warn'],
    ['unreal', 'bad file name + default mesh name → F2 fail', { fileName: 'Wooden Crate 1.fbx', defaultName: true }, 'F2'],
    ['unreal', '40 m part over 30 m → S6', { dims: [4000, 800, 1000] }, 'S6'],
    ['unreal', '40 m hull over 30 m → C7', { dims: [4000, 800, 1000] }, 'C7'],
    ['unreal', 'stationary + overlapping UV1 → U4', { overlapUV1: true, req: { lighting: 'stationary' } }, 'U4'],
    ['unreal', 'Lumen/Nanite: missing LOD2 is only info → B1 info', { dropLod2: true, req: { lighting: 'lumen' }, platform: 'pc' }, 'B1', 'info'],
    ['unreal', 'Lumen/Nanite on mobile → B0 warn', { req: { lighting: 'lumen' } }, 'B0', 'warn'],
    ['unreal', 'exterior only + interior part → G10 warn', { rename0: 'SM_Test_Interior_LOD0' }, 'G10', 'warn'],
    ['unreal', 'pivot empty missing → S3', { req: { pivot: 'empty', pivotEmpty: 'PIVOT_Front' } }, 'S3'],
    ['unreal', 'anchor empty found → S3 pass', { anchor: true, req: { pivot: 'empty', pivotEmpty: 'PIVOT_Front' } }, 'S3', 'pass'],
    ['unreal', 'anchor scale 0.01 → S9 fail', { anchor: true, anchorScale: 0.01 }, 'S9'],
    ['unreal', 'anchor scale 0.01 → S1 names the anchor', { anchor: true, anchorScale: 0.01 }, 'S1', 'fail', /PIVOT_Front/],
    ['unreal', 'ORM with R = G = B → T15', { ormGrey: true }, 'T15'],
    ['unreal', 'flat normal map → T8 fail', { flatN: true }, 'T8'],
    ['unreal', 'open collision hull → C8', { openHull: true }, 'C8'],
    ['unreal', 'numbered maps _1/_2/_3 = one set → T11 pass', { numbered: true }, 'T11', 'pass'],
    ['unreal', 'metres in Unreal → F5 info', { usf: 100 }, 'F5', 'info'],
    ['unity', 'reference 2.1 m at ±3% → S2', { brief: { length: 2.1, width: 1, height: 1, tol: 3 } }, 'S2'],
    ['unity', 'reference 2.1 m at ±10% → S2 pass', { brief: { length: 2.1, width: 1, height: 1, tol: 10 } }, 'S2', 'pass'],
    ['unity', 'long side on X when Y wanted → S10', { brief: { longAxis: 'Y' } }, 'S10'],
    ['unity', 'front edge pivot → S3 pass', { frontPivot: true, req: { pivot: 'frontEdge' } }, 'S3', 'pass'],
    ['unity', 'centre pivot when front edge wanted → S3', { req: { pivot: 'frontEdge' } }, 'S3'],
    ['unity', 'pivot not at bottom centre → S3', { offPivot: true }, 'S3'],
    ['unity', 'default object name → N0', { defaultName: true }, 'N0'],
    ['unity', 'missing LOD2 → B1', { dropLod2: true }, 'B1'],
  ];
  for (const [key, label, change, id, st, re] of cases) {
    const r = await review(key, change);
    const ok = is(r, id, st) && (!re || r.results.some((x) => x.id === id && re.test(x.detail)));
    expect(`${key}: ${label}`, ok, ok ? '' : bad(r).join(' | '));
  }
  // FBX axis systems: file vector → three.js (X right, Y up, Z front; site Y = −Z)
  const map = (axes, v) => new THREE.Vector3(...v).applyMatrix4(axisMatrix({ axes })).toArray().map((x) => Math.round(x));
  const same = (a, b) => a.every((x, i) => x === b[i]);
  expect('axes: Y-up file is unchanged', same(map({ UpAxis: 1, UpAxisSign: 1, FrontAxis: 2, FrontAxisSign: 1, CoordAxis: 0, CoordAxisSign: 1 }, [1, 2, 3]), [1, 2, 3]));
  expect('axes: Z-up, -Y front → file Z is up', same(map({ UpAxis: 2, UpAxisSign: 1, FrontAxis: 1, FrontAxisSign: -1, CoordAxis: 0, CoordAxisSign: 1 }, [1, 2, 3]), [1, 3, -2]));
  expect('axes: Z-up, -X front, -Y right → file X/Y swap', same(map({ UpAxis: 2, UpAxisSign: 1, FrontAxis: 0, FrontAxisSign: -1, CoordAxis: 1, CoordAxisSign: -1 }, [1, 2, 3]), [-2, 3, -1]));
  const fits = typesForSize(146.5);
  expect('146.5 m model → suggests a building type', fits.length > 0 && fits.every((k) => k.startsWith('building')), fits.join(', '));
  return report;
}
