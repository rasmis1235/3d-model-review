// Reads the raw FBX file (before three.js touches it) to get facts the
// loader hides: binary vs ASCII, version, units, up axis, the original
// object names (three.js sanitises them) and whether media is embedded.

const MAGIC = 'Kaydara FBX Binary  ';

export function readFbxMeta(buffer) {
  const bytes = new Uint8Array(buffer);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 20));
  if (head === MAGIC) return readBinary(buffer, bytes);
  return readAscii(new TextDecoder('latin1').decode(bytes));
}

function readBinary(buffer, bytes) {
  const view = new DataView(buffer);
  const version = view.getUint32(23, true);
  const wide = version >= 7500;
  const meta = {
    binary: true,
    version,
    unitScaleFactor: 1,
    upAxis: 1,
    models: [],      // { name, type }
    materials: [],
    textures: [],    // referenced file names
    embeddedMedia: 0,
    embeddedNames: [],
    parseError: null,
  };
  const dec = new TextDecoder('utf-8');

  function readNode(offset) {
    let endOffset, numProps, propLen, nameLen, p = offset;
    if (wide) {
      endOffset = Number(view.getBigUint64(p, true)); p += 8;
      numProps = Number(view.getBigUint64(p, true)); p += 8;
      propLen = Number(view.getBigUint64(p, true)); p += 8;
    } else {
      endOffset = view.getUint32(p, true); p += 4;
      numProps = view.getUint32(p, true); p += 4;
      propLen = view.getUint32(p, true); p += 4;
    }
    nameLen = view.getUint8(p); p += 1;
    if (endOffset === 0) return null;
    const name = dec.decode(bytes.subarray(p, p + nameLen)); p += nameLen;
    const props = [];
    const propsEnd = p + propLen;
    for (let i = 0; i < numProps && p < propsEnd; i++) {
      const t = String.fromCharCode(bytes[p]); p += 1;
      switch (t) {
        case 'Y': props.push(view.getInt16(p, true)); p += 2; break;
        case 'C': props.push(!!bytes[p]); p += 1; break;
        case 'I': props.push(view.getInt32(p, true)); p += 4; break;
        case 'F': props.push(view.getFloat32(p, true)); p += 4; break;
        case 'D': props.push(view.getFloat64(p, true)); p += 8; break;
        case 'L': props.push(Number(view.getBigInt64(p, true))); p += 8; break;
        case 'f': case 'd': case 'l': case 'i': case 'b': {
          const len = view.getUint32(p, true);
          const comp = view.getUint32(p + 8, true);
          p += 12 + comp;
          props.push({ array: t, length: len });
          break;
        }
        case 'S': {
          const len = view.getUint32(p, true); p += 4;
          props.push(dec.decode(bytes.subarray(p, p + len))); p += len;
          break;
        }
        case 'R': {
          const len = view.getUint32(p, true); p += 4;
          props.push({ raw: len }); p += len;
          break;
        }
        default:
          throw new Error('Unknown FBX property type ' + t);
      }
    }
    p = propsEnd;
    const children = [];
    while (p < endOffset) {
      const child = readNode(p);
      if (!child) break;
      children.push(child.node);
      p = child.end;
    }
    return { node: { name, props, children }, end: endOffset };
  }

  try {
    let p = 27;
    const top = [];
    while (p < bytes.length - 13) {
      const r = readNode(p);
      if (!r) break;
      top.push(r.node);
      p = r.end;
    }
    collect(top, meta);
  } catch (e) {
    meta.parseError = String(e.message || e);
  }
  return meta;
}

const cleanName = (s) => String(s).split('\u0000')[0];

function collect(top, meta) {
  const gs = top.find((n) => n.name === 'GlobalSettings');
  const p70 = gs && gs.children.find((c) => c.name === 'Properties70');
  if (p70) {
    for (const P of p70.children) {
      const key = P.props[0];
      const val = P.props[P.props.length - 1];
      if (key === 'UnitScaleFactor') meta.unitScaleFactor = val;
      if (key === 'UpAxis') meta.upAxis = val;
      if (/^(UpAxis|UpAxisSign|FrontAxis|FrontAxisSign|CoordAxis|CoordAxisSign|OriginalUpAxis|OriginalUpAxisSign)$/.test(key)) (meta.axes ??= {})[key] = val;
    }
  }
  const objects = top.find((n) => n.name === 'Objects');
  if (!objects) return;
  const byId = new Map();
  for (const o of objects.children) {
    if (o.name === 'Model') {
      const model = { id: o.props[0], name: cleanName(o.props[1]), type: o.props[2], t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], parent: null };
      const mp = o.children.find((c) => c.name === 'Properties70');
      for (const P of mp?.children || []) {
        const v = P.props.slice(4).map(Number);
        if (P.props[0] === 'Lcl Translation') model.t = v;
        else if (P.props[0] === 'Lcl Rotation') model.r = v;
        else if (P.props[0] === 'Lcl Scaling') model.s = v;
        else if (P.props[0] === 'PreRotation') model.pre = v;
      }
      byId.set(model.id, model);
      meta.models.push(model);
    } else if (o.name === 'Material') {
      meta.materials.push(cleanName(o.props[1]));
    } else if (o.name === 'Texture') {
      const fn = o.children.find((c) => c.name === 'RelativeFilename' || c.name === 'FileName');
      if (fn) meta.textures.push(baseName(fn.props[0]));
    } else if (o.name === 'Video') {
      const content = o.children.find((c) => c.name === 'Content');
      const raw = content && content.props[0];
      if (raw && raw.raw > 0) {
        meta.embeddedMedia++;
        const fn = o.children.find((c) => c.name === 'RelativeFilename' || c.name === 'Filename');
        meta.embeddedNames.push(fn ? baseName(fn.props[0]) : cleanName(o.props[1]));
      }
    }
  }
  meta.textures = [...new Set(meta.textures.filter(Boolean))];
  // parent links between models (Connections: C "OO", child, parent)
  const conns = top.find((n) => n.name === 'Connections');
  for (const c of conns?.children || []) {
    if (c.props[0] !== 'OO') continue;
    const child = byId.get(c.props[1]), parent = byId.get(c.props[2]);
    if (child && parent) child.parent = parent.name;
  }
}

function readAscii(text) {
  const meta = {
    binary: false, version: null, unitScaleFactor: 1, upAxis: 1,
    models: [], materials: [], textures: [], embeddedMedia: 0, embeddedNames: [], parseError: null,
  };
  const v = text.match(/FBXVersion:\s*(\d+)/); if (v) meta.version = +v[1];
  const u = text.match(/"UnitScaleFactor",\s*"double",\s*"Number",\s*"",\s*([-\d.eE]+)/); if (u) meta.unitScaleFactor = +u[1];
  const a = text.match(/"UpAxis",\s*"int",\s*"Integer",\s*"",\s*(\d)/); if (a) meta.upAxis = +a[1];
  for (const m of text.matchAll(/Model:\s*-?\d+,\s*"Model::([^"]*)",\s*"([^"]*)"/g)) meta.models.push({ name: m[1], type: m[2] });
  for (const m of text.matchAll(/Material:\s*-?\d+,\s*"Material::([^"]*)"/g)) meta.materials.push(m[1]);
  for (const m of text.matchAll(/RelativeFilename:\s*"([^"]*)"/g)) meta.textures.push(baseName(m[1]));
  meta.textures = [...new Set(meta.textures.filter(Boolean))];
  meta.embeddedMedia = (text.match(/Content:\s*,?\s*"[A-Za-z0-9+/=]{64}/g) || []).length;
  return meta;
}

export function baseName(p) {
  return String(p || '').split(/[\\/]/).pop();
}

// three.js PropertyBinding.sanitizeNodeName equivalent, so raw FBX names can
// be matched back to the loaded objects.
export function sanitize(name) {
  return String(name).replace(/\s/g, '_').replace(/[\[\]\.:\/]/g, '');
}
