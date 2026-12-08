import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { readFbxMeta, baseName } from './fbxmeta.js';

const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// FBXLoader returns a lone top-level empty (e.g. an anchor / locator) AS the scene
// root and overwrites its rotation with the Z-up fix. Put it back under a wrapper
// so the empty is visible to the checks and keeps its own rotation.
function keepRootNode(root) {
  const td = root.userData.transformData;
  if (!root.userData.originalName || !td) return root;
  const wrapper = new THREE.Group();
  const r = (td.rotation || [0, 0, 0]).map(THREE.MathUtils.degToRad);
  const own = new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], td.eulerOrder || 'ZYX'));
  // Z-up files: the loader replaced the node's rotation with the axis fix; move the fix to the wrapper
  if (Math.abs(root.quaternion.dot(own)) < 0.9999) wrapper.quaternion.copy(root.quaternion);
  wrapper.userData.unitScaleFactor = root.userData.unitScaleFactor;
  wrapper.animations = root.animations;
  root.quaternion.copy(own);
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
      scene = keepRootNode(new FBXLoader(manager).parse(buffer, ''));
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
