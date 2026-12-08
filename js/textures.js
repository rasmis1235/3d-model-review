// Reads uploaded texture images and measures what the rules need.

// map suffix -> kind
const KINDS = {
  BC: ['BC', 'BaseColor', 'BaseColour', 'Albedo', 'Diffuse', 'Diff', 'Color', 'Colour', 'Col', 'D', 'A'],
  N: ['N', 'Normal', 'Nrm', 'Nor', 'NormalGL', 'NormalDX'],
  ORM: ['ORM', 'ARM', 'OcclusionRoughnessMetallic'],
  R: ['R', 'Rough', 'Roughness'],
  M: ['M', 'Metal', 'Metallic', 'Metalness', 'MetallicSmoothness', 'MS'],
  AO: ['AO', 'Occlusion', 'AmbientOcclusion'],
  E: ['E', 'Emissive', 'Emission'],
  H: ['H', 'Height', 'Disp', 'Displacement', 'Bump', 'Parallax'],
  O: ['Opacity', 'Alpha', 'Mask'],
};
const SUFFIX = new Map();
for (const [k, arr] of Object.entries(KINDS)) for (const s of arr) SUFFIX.set(s.toLowerCase(), k);
const IMG_EXT = /\.(png|jpe?g|tga|webp|bmp|tiff?|exr)$/i;
const SHOT_HINTS = { front: /front/i, back: /back|rear/i, top: /top|plan|aerial|bird/i, threeQuarter: /3[_\- ]?4|three[_\- ]?quarter|persp|iso|side/i };

export function isImage(name) { return IMG_EXT.test(name); }

export function mapKind(name) {
  const base = name.replace(IMG_EXT, '');
  const m = base.match(/^(.*?)[_\-. ]([A-Za-z]+)$/);
  if (!m) return null;
  const kind = SUFFIX.get(m[2].toLowerCase());
  return kind ? { kind, slotName: m[1].replace(/^T_/i, ''), suffix: m[2] } : null;
}

export function classifyImages(files) {
  const textures = [], screenshots = [];
  for (const f of files) {
    if (!isImage(f.name)) continue;
    if (/^T_/i.test(f.name) || mapKind(f.name)) textures.push(f);
    else screenshots.push(f);
  }
  const views = {};
  for (const [k, re] of Object.entries(SHOT_HINTS)) views[k] = screenshots.some((s) => re.test(s.name));
  return { textures, screenshots, views };
}

export async function analyzeTexture(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const ext = file.name.split('.').pop().toLowerCase();
  const info = { file, name: file.name, ext, sizeKB: Math.round(file.size / 1024) };
  const mk = mapKind(file.name);
  info.kind = mk?.kind || null;
  info.slotName = mk?.slotName || null;
  info.prefixed = /^T_/.test(file.name);

  if (ext === 'png' && buf[0] === 0x89 && buf[1] === 0x50) {
    const dv = new DataView(buf.buffer);
    info.width = dv.getUint32(16);
    info.height = dv.getUint32(20);
    const ct = buf[25];
    info.colorType = ct;
    info.hasAlphaChannel = ct === 4 || ct === 6 || (ct === 3 && hasChunk(buf, 'tRNS'));
  }

  try {
    const bmp = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    info.width ??= bmp.width; info.height ??= bmp.height;
    const scale = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    const sum = [0, 0, 0, 0], sq = [0, 0, 0, 0], cross = { rg: 0, rb: 0, gb: 0 };
    let alphaNot255 = 0;
    for (let i = 0; i < d.length; i += 4) {
      for (let k = 0; k < 4; k++) { const v = d[i + k] / 255; sum[k] += v; sq[k] += v * v; }
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      cross.rg += r * g; cross.rb += r * b; cross.gb += g * b;
      if (d[i + 3] !== 255) alphaNot255++;
    }
    info.mean = sum.map((s) => s / n);
    info.std = sq.map((s, k) => Math.sqrt(Math.max(0, s / n - info.mean[k] ** 2)));
    // correlation between colour channels (1 = the same image in both)
    const corr = (key, a, b) => { const sd = info.std[a] * info.std[b]; return sd > 1e-6 ? (cross[key] / n - info.mean[a] * info.mean[b]) / sd : (Math.abs(info.mean[a] - info.mean[b]) < 0.01 ? 1 : 0); };
    info.corr = { rg: corr('rg', 0, 1), rb: corr('rb', 0, 2), gb: corr('gb', 1, 2) };
    info.alphaUsed = alphaNot255 > 0;
    if (ext !== 'png') info.hasAlphaChannel = info.alphaUsed;
    bmp.close?.();
  } catch (e) {
    info.decodeError = String(e.message || e);
  }
  info.pow2 = isPow2(info.width) && isPow2(info.height);
  return info;
}

function isPow2(n) { return n > 0 && (n & (n - 1)) === 0; }

function hasChunk(buf, type) {
  let p = 8;
  while (p + 8 < buf.length) {
    const len = (buf[p] << 24 | buf[p + 1] << 16 | buf[p + 2] << 8 | buf[p + 3]) >>> 0;
    const t = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    if (t === type) return true;
    if (t === 'IDAT' || t === 'IEND') return false;
    p += 12 + len;
  }
  return false;
}
