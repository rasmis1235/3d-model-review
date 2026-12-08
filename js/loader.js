import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { readFbxMeta, baseName } from './fbxmeta.js';

const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// FBX file axes → three.js axes (X right, Y up, Z front), from GlobalSettings
// UpAxis / FrontAxis / CoordAxis and their signs, the way Unreal and Blender read them.
// FBXLoader only handles UpAxis = Z, so files exported with another front / right axis
// came out rotated.
export function axisMatrix(meta) {
  const a = meta?.axes;
  const unit = (axis, sign) => { const v = [0, 0, 0]; v[axis] = sign < 0 ? -1 : 1; return v; };
  let right, up, front;
  if (a && a.UpAxis != null && a.FrontAxis != null && a.CoordAxis != null && new Set([a.UpAxis, a.FrontAxis, a.CoordAxis]).size === 3) {
    right = unit(a.CoordAxis, a.CoordAxisSign); up = unit(a.UpAxis, a.UpAxisSign); front = unit(a.FrontAxis, a.FrontAxisSign);
  } else if (meta?.upAxis === 2) {
    right = [1, 0, 0]; up = [0, 0, 1]; front = [0, -1, 0]; // FBXLoader's Z-up assumption
  } else {
    right = [1, 0, 0]; up = [0, 1, 0]; front = [0, 0, 1];
  }
  // rows: three X = right · v, three Y = up · v, three Z = front · v
  return new THREE.Matrix4().set(...right, 0, ...up, 0, ...front, 0, 0, 0, 0, 1);
}

// FBXLoader returns a lone top-level empty (e.g. an anchor / locator) AS the scene
// root and overwrites its rotation with its Z-up fix. Undo that, put the root under
// a wrapper that carries the full file-axis conversion, so the empty stays visible
// to the checks with its own rotation.
function fixRoot(root, meta) {
  const wrapper = new THREE.Group();
  wrapper.userData.unitScaleFactor = root.userData.unitScaleFactor;
  wrapper.animations = root.animations;
  const td = root.userData.transformData;
  if (root.userData.originalName && td) {
    const r = (td.rotation || [0, 0, 0]).map(THREE.MathUtils.degToRad);
    root.rotation.set(r[0], r[1], r[2], td.eulerOrder || 'ZYX');
  } else {
    root.rotation.set(0, 0, 0); // the loader's own group: only ever held the axis fix
  }
  const M = axisMatrix(meta);
  wrapper.matrixAutoUpdate = false;
  wrapper.matrix.copy(M);
  wrapper.userData.axisMirrored = M.determinant() < 0;
  wrapper.add(root);
  return wrapper;
}

// files: File[] (model + textures). Returns { scene, format, meta, warnings, requested, missing }
export async function loadModel(modelFile, otherFiles) {
  const byName = new Map();
  const blobUrls = [];
  for (const f of otherFiles) {
    const url = URL.createObjectURL(f);
    blobUrls.push(url);
    byName.set(f.name.toLowerCase(), url);
  }
  const requested = new Set();
  const missing = new Set();

  const manager = new THREE.LoadingManager();
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  manager.setURLModifier((url) => {
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    const name = decodeURIComponent(baseName(url));
    requested.add(name);
    const hit = byName.get(name.toLowerCase());
    if (hit) return hit;
    missing.add(name);
    return BLANK_PNG;
  });

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args.map(String).join(' '));
    origWarn.apply(console, args);
  };

  const buffer = await modelFile.arrayBuffer();
  const ext = modelFile.name.split('.').pop().toLowerCase();
  let scene, meta = null, format;
  try {
    if (ext === 'fbx') {
      format = 'fbx';
      meta = readFbxMeta(buffer);
      scene = fixRoot(new FBXLoader(manager).parse(buffer, ''), meta);
    } else if (ext === 'glb' || ext === 'gltf') {
      format = 'glb';
      const gltf = await new GLTFLoader(manager).parseAsync(ext === 'gltf' ? new TextDecoder().decode(buffer) : buffer, '');
      scene = gltf.scene;
      scene.animations = gltf.animations;
    } else {
      throw new Error('Unsupported file type .' + ext + ' (use FBX or GLB)');
    }
  } finally {
    console.warn = origWarn;
  }

  // let texture loads settle (they are async image loads)
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    manager.onLoad = finish;
    setTimeout(finish, 4000);
    // if nothing was queued onLoad never fires
    setTimeout(() => { if (requested.size === 0) finish(); }, 50);
  });

  scene.updateMatrixWorld(true);
  return {
    scene, format, meta, buffer,
    warnings: [...new Set(warnings)],
    requested: [...requested],
    missing: [...missing],
    dispose: () => blobUrls.forEach((u) => URL.revokeObjectURL(u)),
  };
}
