import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { readFbxMeta, baseName } from './fbxmeta.js';

const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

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
      scene = new FBXLoader(manager).parse(buffer, '');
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
