import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export class Viewer {
  constructor(el) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1b1f27);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(40, 80, 30);
    this.scene.add(sun);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.helpers = new THREE.Group();
    this.scene.add(this.helpers);
    this.overlays = [];
    this.wire = false;
    this.showCollision = true;
    this.lod = 0;
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    const loop = () => { this.controls.update(); this.renderer.render(this.scene, this.camera); requestAnimationFrame(loop); };
    loop();
  }

  resize() {
    const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  show(model, facts) {
    this.clear();
    this.facts = facts;
    // the model is in file units: scale to metres so the grid reads in metres
    const holder = new THREE.Group();
    holder.scale.setScalar(facts.mpu);
    holder.add(model);
    this.root.add(holder);
    this.holder = holder;

    const collisionMat = new THREE.MeshBasicMaterial({ color: 0x3ddc84, wireframe: true, transparent: true, opacity: 0.6 });
    for (const m of facts.collision) m.obj.material = collisionMat;

    const box = facts.bbox.isEmpty() ? new THREE.Box3().setFromObject(holder) : facts.bbox.clone();
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 1);
    const step = span < 40 ? 1 : span < 200 ? 5 : 10; // metres per grid cell
    const extent = Math.ceil((span * 1.6) / step) * step;
    const grid = new THREE.GridHelper(extent, extent / step, 0x5c6577, 0x2c323d);
    this.helpers.add(grid);
    const axes = new THREE.AxesHelper(Math.max(1, span * 0.08));
    this.helpers.add(axes);

    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.length() * 0.75, 1);
    this.camera.near = r / 500; this.camera.far = r * 50; this.camera.updateProjectionMatrix();
    this.camera.position.set(c.x + r * 0.9, c.y + r * 0.6, c.z + r * 1.1);
    this.controls.target.copy(c);
    this.setLod(0);
  }

  clear() {
    this.root.clear();
    this.helpers.clear();
    this.overlays = [];
  }

  setLod(lod) {
    this.lod = lod;
    if (!this.facts) return;
    for (const m of this.facts.render) m.obj.visible = lod === 'all' || m.lod === lod;
    for (const m of this.facts.collision) m.obj.visible = this.showCollision;
  }

  setWire(on) {
    this.wire = on;
    if (!this.facts) return;
    for (const m of this.facts.render) {
      (Array.isArray(m.obj.material) ? m.obj.material : [m.obj.material]).forEach((mat) => { if (mat) mat.wireframe = on; });
    }
  }

  setCollision(on) { this.showCollision = on; this.setLod(this.lod); }

  highlight(names) {
    for (const o of this.overlays) o.removeFromParent();
    this.overlays = [];
    if (!this.facts || !names?.length) return;
    const set = new Set(names);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff3b5c, wireframe: true, depthTest: false, transparent: true, opacity: 0.85 });
    let lodToShow = null;
    for (const m of this.facts.meshes) {
      if (!set.has(m.name)) continue;
      const ov = new THREE.Mesh(m.obj.geometry, mat);
      ov.renderOrder = 10;
      m.obj.add(ov);
      this.overlays.push(ov);
      if (m.role === 'render' && lodToShow === null) lodToShow = m.lod;
    }
    if (lodToShow !== null && this.lod !== 'all' && lodToShow !== this.lod) {
      this.setLod(lodToShow);
      return lodToShow;
    }
    return null;
  }

  snapshot() { return this.renderer.domElement.toDataURL('image/png'); }
}

// Draws a lightmap (UV1) analysis: islands in muted colours, overlap red, padding problems orange.
export function drawUV(canvas, uv) {
  const res = uv.res;
  canvas.width = res; canvas.height = res;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(res, res);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const src = y * res + x;
    const dst = ((res - 1 - y) * res + x) * 4; // v up
    const o = uv.owner[src];
    let r = 24, g = 27, b = 34;
    if (o !== -1) {
      const h = (o * 0.61803) % 1;
      [r, g, b] = hsl(h, 0.35, 0.45);
    }
    if (uv.tooClose[src]) { r = 255; g = 166; b = 0; }
    if (uv.overlap[src]) { r = 255; g = 40; b = 70; }
    img.data[dst] = r; img.data[dst + 1] = g; img.data[dst + 2] = b; img.data[dst + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function hsl(h, s, l) {
  const f = (n) => { const k = (n + h * 12) % 12; const a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
