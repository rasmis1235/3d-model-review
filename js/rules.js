import { FIXED, ENGINES, LIGHTING, MANNEQUIN_CORE, MANNEQUIN_FAMILY } from './presets.js';

// status: fail (must fix) | warn (should fix) | pass | info (manual / FYI) | skip
export const CATEGORY_LABELS = [
  ['file', 'File & export'],
  ['naming', 'Naming'],
  ['budget', 'Triangle budget & LODs'],
  ['scale', 'Scale, pivot & size'],
  ['geometry', 'Geometry'],
  ['uv', 'UVs'],
  ['materials', 'Materials'],
  ['textures', 'Textures'],
  ['collision', 'Collision'],
  ['skeletal', 'Skeleton & sockets'],
  ['delivery', 'Delivery'],
];

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const m = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US') + ' m';
const cm = (n) => fmt(n * 100) + ' cm';
const pct = (n) => (Math.round(n * 1000) / 10) + '%';
const list = (arr, max = 8) => arr.slice(0, max).join(', ') + (arr.length > max ? ` … (+${arr.length - max} more)` : '');
const DEFAULT_MAT = /^(Material|Mat|Default|DefaultMaterial|Fbx ?Default ?Material|WorldGridMaterial|lambert\d*|phong\d*|blinn\d*|standardSurface\d*|No Name|None)([._ ]?\d+)?$/i;
const DEFAULT_OBJ = /^(Cube|Plane|Cylinder|Sphere|Circle|Cone|Torus|Mesh|Object|Untitled|Box|pCube|pPlane|pCylinder|polySurface)([._ ]?\d+)?(_LOD\d)?$/i;
const MOBILE_LIKE = (p) => p !== 'pc';

// form: { assetName, platform, engine, normalConvention, licence, lightmapRes, paddingPx, brief }
// req:  requirement choices from the form (see presets.defaultRequirements)
export function runRules(F, T, images, budget, req, form) {
  const out = [];
  const add = (cat, id, title, status, detail = '', fix = '', targets = []) => out.push({ cat, id, title, status, detail, fix, targets });
  const E = ENGINES[form.engine] || ENGINES.other;
  const C = budget.cat;
  const kind = budget.kind;
  const isChar = kind === 'character';
  const asset = (form.assetName || '').trim();
  const lods = F.lods;
  const lodKeys = Object.keys(lods).map(Number).sort((a, b) => a - b);
  const L0 = lods[0];
  const renderL0 = L0 ? L0.meshes : [];

  // Parents (empties / groups) whose scale is not 1 scale everything under them.
  const models = F.meta?.models || [];
  const parentNames = new Set(models.map((x) => x.parent).filter(Boolean));
  const scaledParents = models.filter((x) => parentNames.has(x.name) && x.s && x.s.some((v) => Math.abs(Math.abs(v) - 1) > 0.001));
  const parentScale = scaledParents.reduce((p, x) => p * Math.abs(x.s[0]), 1);
  const sizeVal = (() => { if (!L0) return 0; const s = L0.bbox.getSize(L0.bbox.min.clone()); return isChar ? s.y : Math.max(s.x, s.y, s.z); })();
  const inRange = (v) => v >= C.size[0] * 0.9 && v <= C.size[1] * 1.1;
  const sizeOk = !L0 || inRange(sizeVal);
  // k: how much the file is shrunk / grown by a parent scale. Fixed tolerances (cm) are scaled by it,
  // so a model exported 100x too small is not judged with full-size tolerances.
  const k = !sizeOk && scaledParents.length && inRange(sizeVal / parentScale) ? parentScale : 1;
  const tolM = (metres) => metres * k;
  const len = (v) => (k !== 1 ? `${cm(v / k)} (at the intended scale)` : cm(v));
  const skinned = F.render.filter((x) => x.skinned);
  const ue = form.engine === 'unreal';
  const meshPrefix = (skinned.length || isChar) ? E.skelPrefix : E.meshPrefix;
  const LM = LIGHTING[req.lighting] || LIGHTING.dynamic;
  const nanite = !!LM.nanite;
  const renderNames = F.render.map((x) => x.name);
  const defaults = renderNames.filter((n) => DEFAULT_OBJ.test(n) || /\.\d{3}/.test(n));
  const meshRe = new RegExp(`^${meshPrefix || ''}[A-Za-z0-9]+(_[A-Za-z0-9]+)*$`);
  const badMeshNames = req.naming ? renderNames.filter((n) => !meshRe.test(n)) : [];
  const meshNamesOk = renderNames.length > 0 && !defaults.length && !badMeshNames.length;

  // ---------------- FILE ----------------
  if (F.format === 'fbx') {
    if (E.format === 'glb') add('file', 'F1', 'Format suits the engine', 'warn', 'FBX uploaded; web engines load glTF / GLB.', 'Export GLB (binary glTF) from Blender: File › Export › glTF 2.0, format GLB.');
    else if (F.meta?.binary) add('file', 'F1', 'FBX is binary', 'pass', `FBX version ${F.meta.version}.`);
    else add('file', 'F1', 'FBX is binary', 'fail', 'File is ASCII FBX.', 'Export FBX in binary format (the default in Blender, Maya and Max).');
  } else {
    add('file', 'F1', 'Format suits the engine', E.format === 'fbx' ? 'warn' : 'pass', E.format === 'fbx' ? `GLB uploaded; ${E.label} projects usually import FBX.` : 'GLB / glTF.', 'Also export a binary FBX for the engine.');
  }

  const fileBase = F.fileName.replace(/\.[^.]+$/, '');
  const nameProblems = [];
  if (/\s/.test(fileBase)) nameProblems.push('contains spaces');
  if (/(\s\d+|\(\d+\))$/.test(fileBase)) nameProblems.push('ends with a copy number like " 1" or "(1)"');
  if (/_\.|\.\.|\.\d{3}$|_$/.test(fileBase)) nameProblems.push('has "_." / ".001" / trailing "_"');
  if (/[^A-Za-z0-9_\-]/.test(fileBase)) nameProblems.push('has characters other than A–Z, 0–9, _ and -');
  if (req.naming && meshPrefix && !fileBase.startsWith(meshPrefix)) nameProblems.push(`does not start with ${meshPrefix}`);
  add('file', 'F2', 'File name is clean', nameProblems.length ? (meshNamesOk ? 'warn' : 'fail') : 'pass',
    nameProblems.length ? `"${F.fileName}" ${nameProblems.join('; ')}.` : `"${F.fileName}"`,
    `Rename like ${req.naming ? meshPrefix : ''}${asset || 'AssetName'}.${F.format === 'fbx' ? 'fbx' : 'glb'} — letters, digits and _ only.${meshNamesOk ? ' (Only a warning: the mesh names inside the file are fine.)' : ''}`);

  const mb = F.fileSize / 1048576;
  add('file', 'F3', `File size ≤ ${budget.fileMB} MB`, mb > budget.fileMB ? 'warn' : 'pass', `${mb.toFixed(1)} MB.`, 'Remove unused objects, hidden meshes, unused UV/colour layers and embedded media.');

  if (F.format === 'fbx') {
    const emb = F.meta?.embeddedMedia || 0;
    add('file', 'F4', 'No embedded textures', emb ? 'fail' : 'pass',
      emb ? `${emb} image(s) embedded in the FBX${F.meta.embeddedNames.length ? ': ' + list(F.meta.embeddedNames) : ''}.` : '',
      'FBX export: turn OFF "Embed Textures" and deliver textures as separate files.');
    const usf = F.usf;
    const unitName = usf === 100 ? 'metres' : usf === 1 ? 'centimetres' : 'custom';
    const want = E.units === 'cm' ? 1 : E.units === 'm' ? 100 : null;
    const convertsOk = E.units === 'cm' && usf === 100; // Unreal reads UnitScaleFactor and converts metres to cm
    add('file', 'F5', `Units${E.units ? ` are ${E.units === 'cm' ? 'centimetres' : 'metres'} (${E.label})` : ''}`, want == null || Math.abs(usf - want) < 1e-6 ? 'pass' : convertsOk ? 'info' : 'warn',
      `UnitScaleFactor = ${usf} (${unitName}).${convertsOk ? ` ${E.label} converts metres on import, so this is fine.` : ''}`,
      E.units === 'cm' ? 'Blender: Unit Scale 0.01 + Length cm, or export with "Apply Scalings: FBX Units Scale". Maya/Max: system units cm.' : 'Blender: Unit Scale 1.0, metres; export with "Apply Scalings: FBX All" so the import scale is 1.');
    if (F.meta?.parseError) add('file', 'F6', 'FBX header readable', 'warn', F.meta.parseError, 'Re-export the FBX (2018/2020 binary).');
  }
  const lw = F.loaderWarnings.filter((w) => !/Z-UP coordinate system/.test(w));
  if (lw.length) add('file', 'F8', 'Loader warnings', 'info', list(lw, 5));

  // ---------------- NAMING ----------------
  add('naming', 'N0', 'No default object names (Cube.001, pCube1…)', defaults.length ? 'fail' : 'pass', list(defaults), 'Give every object a meaningful name.', defaults);
  if (req.lods > 1) {
    const noLod = renderNames.filter((n) => !/_LOD\d+$/i.test(n));
    add('naming', 'N5', 'LOD meshes end with _LOD0, _LOD1…', noLod.length ? (nanite ? 'info' : 'fail') : 'pass', list(noLod), 'Name LOD meshes <Name>_LOD0, <Name>_LOD1… so the engine builds the LOD group on import.', noLod);
  }
  if (req.naming) {
    const bad = badMeshNames;
    add('naming', 'N1', `Mesh names${meshPrefix ? ` start with ${meshPrefix}` : ''} (letters, digits, _)`, bad.length ? 'fail' : 'pass', bad.length ? `${bad.length} wrong: ${list(bad)}` : `${renderNames.length} OK.`, `e.g. ${meshPrefix}${asset || 'Name'}_LOD0. No spaces or dots.`, bad);
    if (asset) {
      const off = renderNames.filter((n) => !n.toLowerCase().includes(asset.toLowerCase()));
      add('naming', 'N2', `Meshes include the asset name "${asset}"`, off.length ? 'warn' : 'pass', list(off), `Use ${meshPrefix}${asset}_… for every part.`, off);
    }
  }
  const matNames = [...new Set(F.render.flatMap((x) => x.materials.map((mm) => mm.name)))];
  const defMat = matNames.filter((n) => DEFAULT_MAT.test(n) || n === '(unnamed)');
  const badMat = req.naming && ue ? matNames.filter((n) => !/^MI?_[A-Za-z0-9]+(_[A-Za-z0-9]+)*$/.test(n)) : [];
  add('naming', 'N3', req.naming && ue ? 'Material names M_<Name> (no defaults)' : 'Materials have real names', defMat.length || badMat.length ? 'fail' : 'pass',
    [defMat.length ? 'Default names: ' + list(defMat) : '', badMat.length ? 'Wrong format: ' + list(badMat) : ''].filter(Boolean).join('. ') || list(matNames),
    ue ? 'Name slots by what they are: M_Body, M_Glass, M_Roof.' : 'Name materials by what they are: Body, Glass, Roof.');

  // ---------------- BUDGET & LODS ----------------
  const need = [...Array(Math.max(1, req.lods)).keys()];
  const missingLevels = need.filter((i) => !lods[i]);
  if (nanite) {
    add('budget', 'B0', 'Nanite on this platform', MOBILE_LIKE(form.platform) ? 'warn' : 'info',
      MOBILE_LIKE(form.platform) ? 'Lumen / Nanite was chosen, but mobile, VR and web do not support Nanite.' : 'Nanite builds its own LODs, so missing LODs are not errors. Keep LOD0 reasonable for the fallback mesh.',
      'For mobile / VR / web pick Dynamic or Static lighting and deliver hand-made LODs.');
  }
  if (req.lods > 1) {
    add('budget', 'B1', `${req.lods} LOD levels (LOD0…LOD${req.lods - 1})`, missingLevels.length ? (nanite ? 'info' : 'fail') : 'pass',
      missingLevels.length ? `Missing: ${missingLevels.map((i) => 'LOD' + i).join(', ')}. Found: ${lodKeys.map((i) => 'LOD' + i).join(', ') || 'none'}.` : `Levels: ${lodKeys.map((i) => 'LOD' + i).join(', ')}.`,
      'Make lower-detail copies (Decimate or manual) and name them _LOD1, _LOD2…');
    const groups = {};
    F.render.forEach((x) => { (groups[x.group] ??= {})[x.lod] = x; });
    const partsMissing = Object.entries(groups).filter(([, g]) => need.some((i) => !g[i])).map(([k, g]) => `${k} (has ${Object.keys(g).map((i) => 'LOD' + i).join('/')})`);
    if (lodKeys.length > 1) add('budget', 'B2', 'Every part has every LOD', partsMissing.length ? (nanite ? 'warn' : 'fail') : 'pass', partsMissing.length ? list(partsMissing) : `${Object.keys(groups).length} part(s).`, 'Each mesh part needs its own LOD chain.');
    if (L0) {
      const notDown = lodKeys.slice(1).filter((i) => lods[i - 1] && lods[i].tris > lods[i - 1].tris * 0.75).map((i) => `LOD${i} ${fmt(lods[i].tris)} vs LOD${i - 1} ${fmt(lods[i - 1].tris)}`);
      if (lodKeys.length > 1) add('budget', 'B4', 'Each LOD clearly lighter than the one before', notDown.length ? 'warn' : 'pass', notDown.join('; ') || lodKeys.map((i) => `LOD${i} ${fmt(lods[i].tris)}`).join(' · '), 'Aim for about half the triangles per step.');
      const ratioIssues = [];
      for (const [i, [lo, hi], label] of [[1, FIXED.lod1Ratio, '50%'], [2, FIXED.lod2Ratio, '20%']]) {
        if (!lods[i]) continue;
        const r = lods[i].tris / L0.tris;
        if (r < lo || r > hi) ratioIssues.push(`LOD${i} is ${pct(r)} of LOD0 (aim ${label}, ${Math.round(lo * 100)}–${Math.round(hi * 100)}%)`);
      }
      if (lodKeys.length > 1) add('budget', 'B6', 'LOD ratios: LOD1 ≈ 50%, LOD2 ≈ 20% of LOD0', ratioIssues.length ? 'warn' : 'pass',
        ratioIssues.join('; ') || lodKeys.slice(1).filter((i) => i <= 2).map((i) => `LOD${i} ${pct(lods[i].tris / L0.tris)}`).join(' · '),
        'Decimate LOD1 to about half of LOD0 and LOD2 to about a fifth.');
      const outline = [];
      for (const [, set] of Object.entries(groups)) {
        const base = set[0]; if (!base) continue;
        for (const i of [1, 2, 3]) {
          const o = set[i]; if (!o) continue;
          for (const ax of ['x', 'y', 'z']) {
            const a = base.size[ax], b = o.size[ax];
            if (Math.abs(a - b) > Math.max(tolM(0.02), a * FIXED.lodOutlineTol)) { outline.push(`${o.name}: ${{ x: 'X size', y: 'height', z: 'Y size' }[ax]} ${m(b)} vs ${m(a)}`); break; }
          }
        }
      }
      if (lodKeys.length > 1) add('budget', 'B5', 'LODs keep the silhouette (same bounds)', outline.length ? 'fail' : 'pass', outline.length ? list(outline, 6) : `All LODs match LOD0 bounds and height within ${FIXED.lodOutlineTol * 100}%.`, 'Reduce detail inside the silhouette; never drop roofs, corners or overall height.');
    }
  }
  const caps = [budget.lod0, budget.lod1, budget.lod2, budget.lod3];
  for (const i of lodKeys) {
    const cap = caps[i]; const L = lods[i];
    if (!cap) continue;
    const over = L.tris > cap;
    add('budget', 'B3_' + i, `LOD${i} within ${fmt(cap)} triangles`, over ? (nanite ? 'warn' : 'fail') : 'pass', `${fmt(L.tris)} triangles (as triangulated on import; Blender's count can differ slightly).${over && nanite ? ' (Nanite: warning only.)' : ''}`,
      over ? `Remove ${fmt(L.tris - cap)} triangles: delete hidden faces, bake small detail into the normal map, simplify flat areas.` : '', L.meshes.map((x) => x.name));
  }

  // ---------------- SCALE & PIVOT ----------------
  if (L0) {
    const bb = L0.bbox;
    const size = bb.getSize(bb.min.clone());
    const largest = Math.max(size.x, size.y, size.z);
    add('scale', 'S0', 'Measured size', 'info', `${cm(size.x)} wide (X) × ${cm(size.z)} deep (Y) × ${cm(size.y)} tall (Z).`);
    const val = sizeVal;
    const ok = sizeOk;
    const sp = scaledParents.map((x) => `"${x.name}" (scale ${+x.s[0].toFixed(4)})`).join(', ');
    const cause = k !== 1
      ? ` Cause: ${sp} scales everything parented to it; at scale 1 the model would be ${m(val / k)}.`
      : scaledParents.length ? ` Parent with scale ≠ 1: ${sp}.` : ' Wrong export units / scale, or wrong asset type?';
    add('scale', 'S1', 'Real-world size', ok ? 'pass' : 'fail', ok ? '' : `${isChar ? 'Height' : 'Largest side'} ${m(val)} is outside ${m(C.size[0])}–${m(C.size[1])} for "${C.label}".${cause}`,
      k !== 1 ? `Set the scale of ${scaledParents.map((x) => x.name).join(', ')} to 1 and keep the meshes at real size (Blender: clear the empty's scale, then Apply › All Transforms on the meshes), then re-export.` : 'Model at real-world size and apply scale before export.');

    const b = form.brief || {};
    if (b.length || b.width || b.height) {
      const horiz = [size.x, size.z].sort((a, c) => c - a);
      const want = [b.length || 0, b.width || 0].sort((a, c) => c - a);
      const issues = [];
      const tol = b.tol > 0 ? b.tol / 100 : FIXED.briefTol;
      const tolTxt = `${+(tol * 100).toFixed(1)}%`;
      const cmp = (label, got, w) => { if (w > 0 && Math.abs(got - w) / w > tol) issues.push(`${label} ${m(got)} vs ${m(w)} (${pct((got - w) / w)})`); };
      cmp('Length', horiz[0], want[0]); cmp('Width', horiz[1], want[1]); cmp('Height', size.y, b.height || 0);
      add('scale', 'S2', `Size matches the reference (±${tolTxt})`, issues.length ? 'fail' : 'pass', issues.join('; ') || `Within ${tolTxt}: ${m(horiz[0])} × ${m(horiz[1])} × ${m(size.y)}.`, 'Check the model against the reference size / drawings.');
    }
    if (b.longAxis) {
      const along = size.x >= size.z ? 'X' : 'Y';
      add('scale', 'S10', `Long side runs along ${b.longAxis}`, along === b.longAxis ? 'pass' : 'fail',
        `Long side ${m(Math.max(size.x, size.z))} runs along ${along}; X = ${m(size.x)}, Y = ${m(size.z)}. The facing direction of the front cannot be checked automatically: compare with the front render.`,
        `Rotate the model 90° about Z (and the pivot empty with it), apply rotation and re-export. In Blender, judge by the bounding box in world space, not the N-panel Dimensions (those are in the object's own axes).`);
    }

    const piv = req.pivot;
    if (piv === 'bottomCentre') {
      const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
      const off = [];
      if (Math.abs(cx) > 0.05 * size.x + tolM(0.02)) off.push(`X off by ${cm(cx)}`);
      if (Math.abs(cz) > 0.05 * size.z + tolM(0.02)) off.push(`Y off by ${cm(-cz + 0)}`);
      if (Math.abs(bb.min.y) > tolM(FIXED.groundTolCm / 100)) off.push(`bottom at Z ${len(bb.min.y)}`);
      add('scale', 'S3', 'Pivot at bottom centre', off.length ? 'fail' : 'pass', off.join('; '), 'Move the model so its base centre is at 0,0,0 (the origin is the pivot in the engine).');
    } else if (piv === 'corner') {
      const corners = [[bb.min.x, bb.min.z], [bb.min.x, bb.max.z], [bb.max.x, bb.min.z], [bb.max.x, bb.max.z]];
      const at = corners.some(([x, z]) => Math.hypot(x, z) <= tolM(0.02)) && Math.abs(bb.min.y) <= tolM(0.02);
      add('scale', 'S3', 'Pivot at a bottom corner', at ? 'pass' : 'fail', at ? '' : 'Origin is not on a bottom corner.', 'Modular pieces: put the origin on a bottom corner so they snap on the grid.');
      const g = FIXED.gridCm / 100;
      const offGrid = [['width', size.x], ['depth', size.z]].filter(([, v]) => v > 0.3 && Math.abs(v / g - Math.round(v / g)) * g > 0.01).map(([k, v]) => `${k} ${cm(v)}`);
      add('scale', 'S4', 'Piece size fits a 50 cm grid', offGrid.length ? 'warn' : 'pass', offGrid.join('; '), 'Make lengths multiples of 50 cm so pieces line up without gaps.');
    } else if (piv === 'frontEdge' || piv === 'empty') {
      const tol = Math.max(tolM(0.05), 0.02 * Math.max(size.x, size.z));
      const want = (req.pivotEmpty || '').toLowerCase();
      const emp = want ? F.empties.find((e) => e.name.toLowerCase() === want) : null;
      const edges = [[(bb.min.x + bb.max.x) / 2, bb.min.z], [(bb.min.x + bb.max.x) / 2, bb.max.z], [bb.min.x, (bb.min.z + bb.max.z) / 2], [bb.max.x, (bb.min.z + bb.max.z) / 2]];
      const onEdge = (x, z) => edges.some(([ex, ez]) => Math.hypot(x - ex, z - ez) <= tol);
      const grounded = (y) => Math.abs(y - bb.min.y) <= tolM(FIXED.groundTolCm / 100 + 0.01);
      if (piv === 'empty') {
        if (!want) add('scale', 'S3', 'Pivot empty / locator', 'fail', 'No empty name given in the form.', 'Type the name of the empty that marks the pivot.');
        else if (!emp) add('scale', 'S3', `Pivot empty "${req.pivotEmpty}" present`, 'fail', `Not found. Empties in the file: ${list(F.empties.map((e) => e.name), 10) || 'none'}.`, `Add an empty / locator named ${req.pivotEmpty} at the pivot point and export it with the mesh.`);
        else {
          const p = emp.position;
          const base = bb.min.y;
          add('scale', 'S3', `Pivot empty "${emp.name}" at ground level`, grounded(p.y) ? 'pass' : 'fail',
            `Found at X ${cm(p.x)}, Y ${cm(-p.z + 0)}, Z ${cm(p.y)}${emp.scale && Math.abs(emp.scale - 1) > 0.001 ? `, scale ${+emp.scale.toFixed(4)}` : ''}. Model base is at Z ${len(base)}.`,
            'Put the empty and the bottom of the model both at Z = 0.');
        }
      } else {
        const originOk = onEdge(0, 0) && Math.abs(bb.min.y) <= tolM(FIXED.groundTolCm / 100);
        const empOk = emp && onEdge(emp.position.x, emp.position.z) && grounded(emp.position.y);
        add('scale', 'S3', 'Pivot at front edge centre (bottom)', originOk || empOk ? 'pass' : 'fail',
          originOk ? 'Origin is at the middle of a bottom edge.' : empOk ? `Empty "${emp.name}" marks the front edge centre.` : `Origin is not at the middle of a bottom edge${want ? (emp ? ` and empty "${emp.name}" is not there either` : ` and empty "${req.pivotEmpty}" was not found`) : ''}.`,
          'Put the origin (or the named empty) at Z = 0 in the middle of the front / entrance edge.');
      }
    } else if (piv === 'inside') {
      const inside = bb.clone().expandByScalar(tolM(0.01)).containsPoint({ x: 0, y: 0, z: 0 });
      add('scale', 'S3', 'Pivot inside the model', inside ? 'pass' : 'fail', inside ? 'Check it sits where the item is held / hinged.' : 'Origin is outside the model bounds.', 'Put the origin on the grip / hinge / natural rotation point.');
    }
    if (kind !== 'character' && kind !== 'weapon' && piv !== 'none') {
      const below = F.render.filter((x) => x.geo.belowGroundVerts > 0);
      if (bb.min.y > tolM(0.05)) add('scale', 'S5', 'Model sits on the ground (Z = 0)', 'fail', `Lowest point is ${len(bb.min.y)} above Z = 0 (floating).`, 'Move it down so the base is at Z = 0.');
      else if (below.length && piv === 'bottomCentre') add('scale', 'S5', 'Nothing below the ground', 'warn', below.map((x) => `${x.name}: ${fmt(x.geo.belowGroundVerts)} verts`).join('; '), 'Remove hidden geometry below Z = 0.', below.map((x) => x.name));
    }
    if (req.maxPartM) {
      const tooLong = renderL0.filter((x) => Math.max(x.size.x, x.size.y, x.size.z) / k > req.maxPartM + 0.01);
      add('scale', 'S6', `No mesh part longer than ${req.maxPartM} m`, tooLong.length ? 'fail' : 'pass', tooLong.map((x) => `${x.name}: ${m(Math.max(x.size.x, x.size.y, x.size.z) / k)}`).join('; '), `Split big meshes into parts ≤ ${req.maxPartM} m (better culling, streaming and lightmap resolution).`, tooLong.map((x) => x.name));
    }
    if (kind === 'weapon') {
      const okX = size.x >= size.y && size.x >= size.z;
      add('scale', 'S7', 'Points along +X', okX ? 'pass' : 'warn', okX ? '' : `Longest side runs along ${size.z > size.y ? 'Y' : 'Z'}.`, 'Most engines expect hand-held items to point along +X; rotate and apply rotation.');
    }
  }
  const mirrored = F.render.filter((x) => x.mirrored).map((x) => x.name);
  const scaled = F.render.filter((x) => ['x', 'y', 'z'].some((k) => Math.abs(Math.abs(x.scale[k]) - 1) > 0.001)).map((x) => `${x.name} (${['x', 'y', 'z'].map((k) => +x.scale[k].toFixed(3)).join(', ')})`);
  add('scale', 'S8', 'Transforms applied (scale 1, no negative scale)', mirrored.length ? 'fail' : scaled.length ? 'warn' : 'pass',
    [mirrored.length ? 'Negative scale: ' + list(mirrored) : '', scaled.length ? 'Scale not 1: ' + list(scaled, 4) : ''].filter(Boolean).join('. '),
    scaled.length && F.render.some((x) => ['x', 'y', 'z'].every((k) => Math.abs(Math.abs(x.scale[k]) - 100) < 0.5 || Math.abs(Math.abs(x.scale[k]) - 0.01) < 1e-4))
      ? (sizeOk
        ? 'Scale 100 (or 0.01) is the usual Blender FBX export with "Apply Unit" off. The world size is right, so it is only a warning. To clean it: export with Apply Unit on / "Apply Scalings: FBX Units Scale", or apply the scale before export.'
        : 'Here the scale makes the model the WRONG size (see "Real-world size"): remove it before export.')
      : 'Blender: Ctrl+A › All Transforms before export; recalculate normals after applying a negative scale.', mirrored);
  if (scaledParents.length) {
    add('scale', 'S9', 'Parents / empties have scale 1', sizeOk ? 'warn' : 'fail',
      scaledParents.map((x) => `"${x.name}" (${x.type}) scale ${x.s.map((v) => +v.toFixed(4)).join(', ')} with ${models.filter((c) => c.parent === x.name).length} child object(s)`).join('; ') + (sizeOk ? '. World size is still right.' : '. This changes the size of everything under it.'),
      'Give anchors / empties scale 1 and keep the meshes at real size. Blender: select the empty, Alt+S (clear scale), then fix the meshes with Apply › All Transforms.');
  }

  // ---------------- GEOMETRY ----------------
  const geoRule = (id, title, key, status, fix, unit = '') => {
    const bad = F.render.filter((x) => x.geo[key] > 0);
    add('geometry', id, title, bad.length ? status : 'pass',
      bad.length ? bad.map((x) => `${x.name}: ${fmt(x.geo[key])}${unit}`).slice(0, 8).join('; ') + (bad.length > 8 ? ` … (+${bad.length - 8})` : '') : '', fix, bad.map((x) => x.name));
  };
  {
    const bad = F.render.filter((x) => x.geo.nonManifold > 0);
    add('geometry', 'G1', 'No non-manifold edges (edges shared by 3+ faces)', bad.length ? 'fail' : 'pass',
      bad.length ? bad.map((x) => `${x.name}: ${fmt(x.geo.nonManifold)} (Blender's Select Non-Manifold shows ${fmt(x.geo.nonManifold + x.geo.boundary)}: it also counts the ${fmt(x.geo.boundary)} open edges)`).slice(0, 8).join('; ') + (bad.length > 8 ? ` … (+${bad.length - 8})` : '') : '',
      'Blender: Select › All by Trait › Non Manifold, untick "Boundaries" to see only these. Fix edges shared by 3+ faces.', bad.map((x) => x.name));
  }
  geoRule('G2', 'No zero-area faces', 'zeroArea', 'fail', 'Blender: Mesh › Clean Up › Degenerate Dissolve, then Merge by Distance.');
  geoRule('G3', 'No duplicate / doubled faces', 'duplicate', 'fail', 'Blender: Mesh › Clean Up › Merge by Distance; delete doubled faces.');
  geoRule('G4', 'Consistent face winding', 'inconsistent', 'fail', 'Select all › Mesh › Normals › Recalculate Outside (Shift+N).', ' edges');
  geoRule('G5', 'Normals face outwards', 'inward', 'fail', 'Recalculate Outside (Shift+N); check with the Face Orientation overlay (blue = out).', ' inside-out part(s)');
  geoRule('G6', 'No loose tiny parts', 'tiny', 'warn', 'Blender: Mesh › Clean Up › Delete Loose.', ' tiny piece(s)');
  geoRule('G8', 'Open edges (holes)', 'boundary', 'warn', 'Fine for flat cards (leaves, glass panes); close holes elsewhere.', ' open edges');
  if (req.exteriorOnly) {
    const inner = [...F.render, ...F.collision].map((x) => x.name).filter((n) => /interior|floor|stair/i.test(n));
    add('geometry', 'G10', 'Exterior only: no interior, floor or stairs parts', inner.length ? 'warn' : 'pass', list(inner), 'Delete interior parts from an exterior-only model (deliver the interior as its own asset).', inner);
  }
  add('geometry', 'G9', 'No interior / hidden faces', 'info', 'Cannot be fully auto-checked: look in X-ray for faces nobody will ever see.');

  // ---------------- UV ----------------
  const noUV0 = F.render.filter((x) => !x.hasUV0).map((x) => x.name);
  add('uv', 'U1', 'UV0 (textures) on every mesh', noUV0.length ? 'fail' : 'pass', list(noUV0), 'Unwrap UV channel 0.', noUV0);
  const many = F.render.filter((x) => x.uvChannels > 2).map((x) => `${x.name} (${x.uvChannels})`);
  add('uv', 'U7', 'Max 2 UV channels', many.length ? 'warn' : 'pass', list(many), 'Delete unused UV maps.');
  const w0 = F.render.filter((x) => x.uv0);
  if (w0.length) {
    const ovl0 = w0.filter((x) => x.uv0.overlapPct > 0.002);
    add('uv', 'U8', 'UV0 overlaps (texture UV)', ovl0.length ? 'info' : 'pass', ovl0.map((x) => `${x.name}: ${pct(x.uv0.overlapPct)}`).join('; '), 'Fine for tiling, trim sheets, atlases and mirroring. Only a problem if you bake unique maps (AO, normal) into UV0.', ovl0.map((x) => x.name));
  }
  if (req.texelDensity && L0) {
    const bcs = T.filter((t) => t.kind === 'BC');
    const texRes = bcs.length ? Math.max(...bcs.map((t) => t.width || 0)) : budget.texMax;
    const tot = renderL0.reduce((s, x) => { if (x.texel) { s.uv += x.texel.uvArea; s.cm2 += x.texel.cm2; } return s; }, { uv: 0, cm2: 0 });
    if (tot.cm2 > 0 && tot.uv > 0) {
      const d = texRes * Math.sqrt(tot.uv / tot.cm2);
      const ok = d >= req.texelDensity / 2 && d <= req.texelDensity * 2;
      add('uv', 'U10', `Texel density ≈ ${req.texelDensity} px/cm`, ok ? 'pass' : 'warn', `${d.toFixed(2)} px/cm with a ${texRes}px texture${bcs.length ? '' : ' (assumed)'}.`, 'Scale UV islands so every asset has about the same pixels per cm.');
    }
  }
  if (LM.uv1) {
    const noUV1 = F.render.filter((x) => !x.hasUV1).map((x) => x.name);
    add('uv', 'U2', 'Lightmap UV (UV1) on every mesh and LOD', noUV1.length ? 'fail' : 'pass', list(noUV1), 'Add a 2nd UV map, Lightmap Pack / Smart UV Project, then Pack Islands with margin.', noUV1);
    const withUV1 = F.render.filter((x) => x.uv1);
    const oor = withUV1.filter((x) => x.uv1.outOfRange > 0);
    add('uv', 'U3', 'Lightmap UV inside 0–1', oor.length ? 'fail' : (withUV1.length ? 'pass' : 'skip'), oor.map((x) => `${x.name}: ${x.uv1.outOfRange} verts outside`).join('; '), 'Pack islands inside 0–1.', oor.map((x) => x.name));
    const ovl = withUV1.filter((x) => x.uv1.overlapPct > 0.001);
    add('uv', 'U4', 'Lightmap UV has 0% overlap', ovl.length ? 'fail' : (withUV1.length ? 'pass' : 'skip'), ovl.map((x) => `${x.name}: ${pct(x.uv1.overlapPct)}`).join('; '), 'Every face needs its own lightmap space — no stacked or mirrored islands.', ovl.map((x) => x.name));
    const pad = withUV1.filter((x) => x.uv1.paddingIslands > 0);
    add('uv', 'U5', `Lightmap padding ≥ ${form.paddingPx}px @ ${form.lightmapRes}px`, pad.length ? 'fail' : (withUV1.length ? 'pass' : 'skip'), pad.map((x) => `${x.name}: ${x.uv1.paddingIslands} island(s) too close`).join('; '), `Pack Islands with margin ≈ ${(form.paddingPx / form.lightmapRes).toFixed(3)}.`, pad.map((x) => x.name));
    const usage = withUV1.filter((x) => x.uv1.coverage < FIXED.lightmapCoverage);
    add('uv', 'U6', `Lightmap UV uses the space (≥ ${FIXED.lightmapCoverage * 100}%)`, usage.length ? 'warn' : (withUV1.length ? 'pass' : 'skip'), usage.map((x) => `${x.name}: ${pct(x.uv1.coverage)} used`).join('; '), 'Scale islands up to use the space.', usage.map((x) => x.name));
  }

  // ---------------- MATERIALS ----------------
  if (L0) {
    const nMat = L0.materials.size;
    add('materials', 'MT1', `Max ${budget.materials} material(s) for the whole asset`, nMat > budget.materials ? 'fail' : 'pass', `${nMat} material(s) across all parts: ${list([...L0.materials])}.`, 'Merge materials with an atlas or trim sheet. Each slot is one extra draw call per LOD.');
    const draws = renderL0.reduce((s, x) => s + x.usedSlots, 0);
    add('materials', 'MT2', 'Draw calls (LOD0)', 'info', `${draws} draw call(s) = mesh parts × material slots.`);
  }
  const allMats = []; const seen = new Set();
  for (const x of F.render) for (const mm of x.materials) if (!seen.has(mm.name)) { seen.add(mm.name); allMats.push(mm); }
  if (MOBILE_LIKE(form.platform)) {
    const badTrans = allMats.filter((mm) => mm.transparent && !/glass|window|water|fx|vfx|effect/i.test(mm.name)).map((mm) => mm.name);
    const badMask = allMats.filter((mm) => mm.masked && kind !== 'foliage' && !/leaf|leaves|grass|hair|fence|foliage|plant/i.test(mm.name)).map((mm) => mm.name);
    add('materials', 'MT4', 'Transparency only where needed', badTrans.length || badMask.length ? 'warn' : 'pass',
      [badTrans.length ? 'Translucent: ' + list(badTrans) : '', badMask.length ? 'Alpha-cut: ' + list(badMask) : ''].filter(Boolean).join('. '),
      'Transparent / alpha-cut pixels are expensive on this platform. Use opaque materials except glass, leaves, grass, hair, fences.');
    const white = allMats.filter((mm) => /glass|window/i.test(mm.name) && !mm.hasMap && mm.lum > 0.85).map((mm) => `${mm.name} (${mm.color})`);
    if (white.length) add('materials', 'MT3', 'Glass is tinted (not pure white)', 'warn', list(white), 'Tint glass slightly (grey / blue-green); pure white glass looks like plastic.');
  }
  if (kind === 'foliage' && allMats.length) {
    add('materials', 'MT5', 'Opaque trunk/stem separate from alpha-cut leaves', allMats.length >= 2 || budget.category === 'plant' ? 'pass' : 'warn', list(allMats.map((x) => x.name)), 'Use 2 slots: trunk (opaque) and leaves (masked) — cheaper to render.');
  }

  // ---------------- TEXTURES ----------------
  const hasMaterials = allMats.length > 0;
  if (hasMaterials && F.format === 'fbx') {
    add('textures', 'T1', 'Texture files delivered', T.length ? 'pass' : 'fail', T.length ? `${T.length} texture file(s).` : 'No texture files uploaded.', 'Upload the texture images next to the model (BaseColor, Normal, ORM / Roughness / Metallic…).');
  }
  if (T.length) {
    const unknown = T.filter((t) => !t.kind).map((t) => t.name);
    if (req.naming && ue) {
      const bad = T.filter((t) => !t.prefixed || !t.kind).map((t) => t.name);
      const noAsset = asset ? T.filter((t) => t.prefixed && t.kind && !t.name.toLowerCase().startsWith(`t_${asset.toLowerCase()}`)).map((t) => t.name) : [];
      add('textures', 'T2', `Texture names T_${asset || '<Asset>'}_<Slot>_<Map>`, bad.length ? 'fail' : noAsset.length ? 'warn' : 'pass',
        [bad.length ? 'Wrong format: ' + list(bad) : '', noAsset.length ? `Missing asset name "${asset}": ` + list(noAsset) : ''].filter(Boolean).join('. '),
        `Rename like T_${asset || 'Asset'}_Wall_BC.png, T_${asset || 'Asset'}_Wall_N.png, T_${asset || 'Asset'}_Wall_ORM.png.`);
    } else if (unknown.length) {
      add('textures', 'T2', 'Texture map type readable from the name', 'warn', list(unknown), 'End file names with the map type: _BaseColor, _Normal, _Roughness, _Metallic, _AO or _ORM.');
    }
    const jpeg = T.filter((t) => /^jpe?g$/.test(t.ext) && t.kind !== 'BC').map((t) => t.name);
    const jpegBC = T.filter((t) => /^jpe?g$/.test(t.ext) && t.kind === 'BC').map((t) => t.name);
    const odd = T.filter((t) => !['png', 'tga', 'jpg', 'jpeg', 'webp'].includes(t.ext)).map((t) => t.name);
    add('textures', 'T4', 'Lossless format for data maps (PNG / TGA)', jpeg.length || odd.length ? 'fail' : jpegBC.length && form.engine !== 'web' ? 'warn' : 'pass',
      [jpeg.length ? 'JPEG data maps: ' + list(jpeg) : '', odd.length ? 'Unsupported: ' + list(odd) : '', jpegBC.length && form.engine !== 'web' ? 'JPEG colour: ' + list(jpegBC) : ''].filter(Boolean).join('. '),
      'JPEG artefacts break normal / roughness / ORM maps. Save as 8-bit PNG or TGA.');
    const notPow2 = T.filter((t) => t.width && !t.pow2).map((t) => `${t.name} (${t.width}×${t.height})`);
    add('textures', 'T5', 'Power-of-two sizes', notPow2.length ? 'fail' : 'pass', list(notPow2), 'Resize to 256 / 512 / 1024 / 2048 / 4096.');
    const tooBig = T.filter((t) => Math.max(t.width || 0, t.height || 0) > budget.texMax).map((t) => `${t.name} (${t.width}px)`);
    add('textures', 'T6', `Texture size ≤ ${budget.texMax}px`, tooBig.length ? 'fail' : 'pass', list(tooBig), `Resize to ${budget.texMax}px or less.`);
    const rgba = T.filter((t) => t.hasAlphaChannel && (!t.alphaUsed || (t.kind === 'BC' && kind !== 'foliage')));
    add('textures', 'T7', 'No unneeded alpha channels', rgba.length ? 'warn' : 'pass', rgba.map((t) => `${t.name} ${t.alphaUsed ? '(alpha used)' : '(RGBA, alpha unused)'}`).join('; '), 'Save maps as RGB (24-bit) unless the alpha is a deliberate cut-out; an unused alpha doubles memory on some platforms.');
    const flat = [];
    for (const t of T) {
      if (!t.std) continue;
      const s = t.std, mu = t.mean;
      if (t.kind === 'ORM') {
        if (s[0] < 0.01) flat.push({ sev: 'fail', msg: `${t.name}: AO (R) is flat${mu[0] > 0.95 ? ' white' : ''}` });
        if (s[1] < 0.01) flat.push({ sev: 'fail', msg: `${t.name}: roughness (G) is one value (${mu[1].toFixed(2)})` });
      } else if ((t.kind === 'AO' || t.kind === 'R') && Math.max(s[0], s[1], s[2]) < 0.01) flat.push({ sev: 'fail', msg: `${t.name}: one flat value` });
      else if (/glass|window/i.test(t.name) && (t.kind === 'BC' || t.kind === 'N')) continue; // constant glass maps are normal
      else if (t.kind === 'BC' && Math.max(s[0], s[1], s[2]) < 0.01) flat.push({ sev: 'warn', msg: `${t.name}: one flat colour` });
      else if (t.kind === 'N' && Math.max(s[0], s[1]) < 0.004) flat.push({ sev: 'fail', msg: `${t.name}: normal map is empty (one flat colour ${t.mean.slice(0, 3).map((v) => Math.round(v * 255)).join(',')}): it adds nothing` });
    }
    add('textures', 'T8', 'No flat / empty maps', flat.some((f) => f.sev === 'fail') ? 'fail' : flat.length ? 'warn' : 'pass', flat.map((f) => f.msg).join('; '), 'Bake real AO / normal detail and paint roughness variation; if a map is truly constant, drop it and use a value in the material.');
    const orm = T.filter((t) => t.kind === 'ORM' && t.corr && t.mean);
    const packIssues = [];
    const CH = ['R (AO)', 'G (roughness)', 'B (metallic)'];
    for (const t of orm) {
      const same = [[0, 1, 'rg'], [0, 2, 'rb'], [1, 2, 'gb']].filter(([a, b, key]) => t.corr[key] > 0.98 && Math.abs(t.mean[a] - t.mean[b]) < 0.03 && Math.abs(t.std[a] - t.std[b]) < 0.03 && t.std[a] > 0.01);
      if (same.length === 3) packIssues.push(`${t.name}: R, G and B are the same grey image (mean ${t.mean[0].toFixed(2)}), so AO, roughness and metallic were not packed${t.mean[2] > 0.2 ? `; metallic ≈ ${t.mean[2].toFixed(2)} makes the whole surface look metal` : ''}`);
      else if (same.length) packIssues.push(`${t.name}: ${same.map(([a, b]) => `${CH[a]} = ${CH[b]}`).join(', ')} (same image copied)`);
    }
    if (orm.length) add('textures', 'T15', 'ORM is packed: R = AO, G = roughness, B = metallic', packIssues.length ? 'fail' : 'pass', packIssues.join('; '),
      'Pack three different maps: R = ambient occlusion, G = roughness, B = metallic (usually black for non-metal buildings). Do not save a greyscale image as ORM.');
    const whiteGlass = T.filter((t) => t.kind === 'BC' && /glass|window/i.test(t.name) && t.mean && Math.min(t.mean[0], t.mean[1], t.mean[2]) > 0.95).map((t) => t.name);
    if (whiteGlass.length) add('textures', 'T14', 'Glass base colour is not pure white', 'warn', list(whiteGlass), 'Tint glass slightly (grey / blue-green); pure white glass looks like plastic.');
    const normals = T.filter((t) => t.kind === 'N' && t.mean && Math.max(t.std[0], t.std[1]) >= 0.004);
    const badN = normals.filter((t) => t.mean[2] < 0.6 || Math.abs(t.mean[0] - 0.5) > 0.12 || Math.abs(t.mean[1] - 0.5) > 0.12).map((t) => t.name);
    if (normals.length) add('textures', 'T9', 'Normal maps are tangent-space', badN.length ? 'fail' : 'pass', badN.length ? `Not bluish/neutral: ${list(badN)}` : '', 'Bake a tangent-space normal map (not object-space, not a height map).');
    const want = req.normal, stated = form.normalConvention;
    const lab = { directx: 'DirectX (Y−)', opengl: 'OpenGL (Y+)' };
    if (normals.length) add('textures', 'T10', want ? `Normal maps are ${lab[want]} for ${E.label}` : 'Normal map convention stated', !stated ? 'fail' : !want || stated === want ? 'pass' : 'warn',
      stated ? `Stated: ${lab[stated]}.` : 'Not stated.',
      !stated ? 'Pick the convention in the form.' : `Flip the green channel, or tick "Flip Green Channel" on import.`);
    if (req.texSet !== 'any') {
      const sets = {};
      for (const t of T) if (t.kind) (sets[(t.slotName || '').toLowerCase()] ??= new Set()).add(t.kind);
      const need = req.texSet === 'orm' ? ['BC', 'N', 'ORM'] : ['BC', 'N', 'R', 'M'];
      const missingIn = (S) => { const out = []; for (const [slot, kinds] of Object.entries(S)) for (const k2 of need) if (!kinds.has(k2) && !(k2 === 'R' && kinds.has('ORM')) && !(k2 === 'M' && kinds.has('ORM'))) out.push(`${slot || '?'} ${k2}`); return out; };
      let missing = missingIn(sets), note = '';
      if (missing.length) {
        // maps numbered _1/_2/_3 (one per file) are one set, not three
        const merged = {};
        for (const [slot, kinds] of Object.entries(sets)) { const b2 = slot.replace(/[_\-]?\d+$/, ''); merged[b2] ??= new Set(); kinds.forEach((x) => merged[b2].add(x)); }
        if (Object.keys(merged).length < Object.keys(sets).length && !missingIn(merged).length) { missing = []; note = ` Numbered maps (${Object.keys(sets).join(', ')}) counted as ${Object.keys(merged).length} set(s); clearer names are T_${asset || 'Asset'}_<Slot>_BC / _N / _ORM.`; }
      }
      add('textures', 'T11', `Each texture set has ${need.join(' + ')}`, missing.length ? 'warn' : 'pass', missing.length ? 'Missing: ' + list(missing) : `${note ? '' : Object.keys(sets).length + ' set(s).'}${note}`.trim(), req.texSet === 'orm' ? 'Pack AO, roughness and metallic into one ORM map (R=AO, G=Rough, B=Metal).' : 'Deliver base colour, normal, roughness and metallic maps.');
      const extra = T.filter((t) => t.kind === 'H').map((t) => t.name);
      if (extra.length) add('textures', 'T3', 'No height / displacement maps', 'warn', list(extra), 'Real-time engines rarely use height maps; bake the detail into the normal map.');
    }
    if (form.engine === 'unreal') add('textures', 'T13', 'Unreal import settings', 'info', 'Base colour: sRGB on. Normal: Normalmap compression. ORM / roughness / metallic / AO: sRGB off (Masks). Wrong flags make materials look too dark.');
    if (form.engine === 'unity') add('textures', 'T13', 'Unity import settings', 'info', 'Normal map: Texture Type = Normal map. Data maps (roughness, AO, mask): sRGB off.');
  }
  if (F.missingTextures.length) add('textures', 'T12', 'All textures the model points to were uploaded', 'warn', list(F.missingTextures), 'Upload these files too, or relink the materials before export.');

  // ---------------- COLLISION ----------------
  if (req.collision) {
    const Cl = F.collision;
    if (!Cl.length) {
      add('collision', 'C1', 'Collision meshes present', 'fail', 'No collision meshes found.', ue ? 'Add simple convex hulls named UCX_<MeshName>_01, _02… (no material).' : 'Add simple box / convex meshes named COL_<Name> (or <Name>_col) for the colliders.');
    } else {
      add('collision', 'C1', 'Collision meshes present', 'pass', `${Cl.length} hull(s).`);
      const nonConvex = [], outside = [], heavy = [], noMesh = [], bigHull = [];
      const modelSize = L0 ? L0.bbox.getSize(L0.bbox.min.clone()) : null;
      const hullTol = Math.max(tolM(0.1), modelSize ? 0.01 * Math.max(modelSize.x, modelSize.y, modelSize.z) : 0);
      const openHull = [];
      const renderByName = new Map(F.render.map((x) => [x.name.toLowerCase(), x]));
      for (const h of Cl) {
        let mesh = null;
        const mm = h.name.match(/^UCX_(.+)_(\d{2,})$/i);
        if (mm) {
          const base = mm[1].toLowerCase();
          mesh = renderByName.get(base) || renderByName.get(base + '_lod0') || F.render.find((x) => x.group.toLowerCase() === base);
          if (!mesh) noMesh.push(h.name);
        } else if (ue) noMesh.push(h.name);
        if (h.geo.convexError != null && h.geo.convexError > 0.01) nonConvex.push(`${h.name} (${m(h.geo.convexError)} dent)`);
        const ref = mesh ? mesh.bbox : (L0 ? L0.bbox : null);
        if (ref) {
          const d = Math.max(ref.min.x - h.bbox.min.x, h.bbox.max.x - ref.max.x, ref.min.y - h.bbox.min.y, h.bbox.max.y - ref.max.y, ref.min.z - h.bbox.min.z, h.bbox.max.z - ref.max.z);
          if (d > hullTol) outside.push(`${h.name} (${cm(d / k)} out)`);
        }
        if (h.tris > 64) heavy.push(`${h.name} (${h.tris} tris)`);
        if (h.geo.boundary > 0 || h.geo.nonManifold > 0) openHull.push(`${h.name} (${h.tris} tris: ${h.geo.boundary} open edge(s)${h.geo.nonManifold ? `, ${h.geo.nonManifold} shared by 3+ faces` : ''})`);
        const hl = Math.max(h.size.x, h.size.y, h.size.z);
        if (req.maxPartM && hl / k > req.maxPartM + 0.01) bigHull.push(`${h.name} (${m(hl / k)})`);
      }
      if (ue) add('collision', 'C2', 'UCX_<MeshName>_NN names match a mesh', noMesh.length ? 'fail' : 'pass', list(noMesh), 'Name each hull after its render mesh: UCX_SM_Name_01 for SM_Name.', noMesh);
      add('collision', 'C8', 'Hulls are closed (no open edges)', openHull.length ? 'fail' : 'pass', list(openHull), 'Every hull must be a closed box / convex shape: fill the holes (Blender: select the hull, F to fill, or rebuild it with Convex Hull).', openHull.map((x) => x.replace(/ \(.*$/, '')));
      add('collision', 'C3', 'Hulls are convex', nonConvex.length ? 'fail' : 'pass', list(nonConvex), 'Use boxes or Convex Hull; split L-shapes into several boxes.');
      add('collision', 'C5', `Hulls sit inside the model (±${cm(hullTol / k)})`, outside.length ? 'fail' : 'pass', list(outside), 'Snap hulls to the visible surfaces.', outside.map((x) => x.replace(/ \(.*$/, '')));
      add('collision', 'C6', 'Hulls are simple (≤ 64 tris)', heavy.length ? 'warn' : 'pass', list(heavy), 'Use plain boxes where possible.');
      if (req.maxPartM) add('collision', 'C7', `No hull longer than ${req.maxPartM} m`, bigHull.length ? 'fail' : 'pass', list(bigHull), `Split big hulls into pieces ≤ ${req.maxPartM} m, matching the mesh parts.`);
    }
  }

  // ---------------- SKELETON & SOCKETS ----------------
  if (isChar || skinned.length) {
    const bones = Math.max(F.boneCount, ...skinned.map((x) => x.skinBones), 0);
    if (!skinned.length) add('skeletal', 'K0', 'Skinned mesh present', 'warn', 'No skinned mesh found.', 'Export the mesh with its armature / skeleton.');
    if (req.skeleton === 'mannequin') {
      const names = new Set(F.boneNames);
      const missing = MANNEQUIN_CORE.filter((b) => !names.has(b));
      const extraB = F.boneNames.filter((b) => !MANNEQUIN_FAMILY.test(b));
      add('skeletal', 'K1', 'Uses the UE5 Mannequin skeleton', missing.length ? 'fail' : 'pass', missing.length ? `Missing bones: ${list(missing)}` : `${bones} bones.`, 'Skin to the UE5 Mannequin skeleton; bone names are case-sensitive.');
      add('skeletal', 'K4', 'No extra bones', extraB.length ? 'warn' : 'pass', list(extraB), 'Remove bones that are not in the Mannequin.');
    } else {
      add('skeletal', 'K1', `Bones ≤ ${budget.bones}`, bones > budget.bones ? 'fail' : 'pass', `${bones} bones.`, 'Remove helper / finger / twist bones the platform does not need.');
    }
    const manyInf = F.loaderWarnings.some((w) => /more than 4 skinning weights/.test(w)) || skinned.some((x) => x.extraInfluences);
    add('skeletal', 'K2', `Max ${budget.influences} bone influences per vertex`, manyInf && budget.influences <= 4 ? 'fail' : 'pass', manyInf ? 'Some vertices have more than 4 weights.' : '', 'Blender: Weights › Limit Total (4), then Normalize All.');
    if (req.naming && E.skelPrefix) {
      const bad = skinned.filter((x) => !x.name.startsWith(E.skelPrefix)).map((x) => x.name);
      add('skeletal', 'K3', `Skeletal meshes named ${E.skelPrefix}`, bad.length ? 'warn' : 'pass', list(bad), `Rename ${E.skelPrefix}<Name>.`);
    }
  }
  const sockets = (req.sockets || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  if (sockets.length) {
    const names = F.empties.map((e) => e.name.replace(/^SOCKET_/, ''));
    const missing = sockets.filter((s) => !names.includes(s));
    add('skeletal', 'K5', `Sockets / attach points: ${sockets.join(', ')}`, missing.length ? 'fail' : 'pass',
      missing.length ? `Missing: ${missing.join(', ')}. Found empties: ${list(F.empties.map((e) => e.name), 10) || 'none'}.` : '',
      'Add empties named SOCKET_<Name> (Unreal) or <Name> at each attach point; names are case-sensitive.');
  }

  // ---------------- DELIVERY ----------------
  if (req.screenshots) {
    const v = images.views;
    const miss = Object.entries({ front: 'front', back: 'back', top: 'top', threeQuarter: '3/4' }).filter(([k]) => !v[k]).map(([, l]) => l);
    add('delivery', 'D1', 'Screenshots: front, back, top, 3/4', miss.length ? 'warn' : 'pass', miss.length ? `Missing: ${miss.join(', ')}.` : '', 'Add renders with "front", "back", "top", "3-4" in the file names.');
  }
  if (req.licence) add('delivery', 'D3', 'Source / licence stated', form.licence?.trim() ? 'pass' : 'fail', form.licence?.trim() || 'Empty.', 'State where the model / scans / textures come from and their licence.');
  add('delivery', 'D5', 'Check in the engine', 'info', 'Import into the engine and look at it on the target device: materials, LOD switching and performance can only be judged there.');

  return out;
}

export function summarize(results) {
  const c = { fail: 0, warn: 0, pass: 0, info: 0, skip: 0 };
  results.forEach((r) => c[r.status]++);
  return { counts: c, verdict: c.fail ? 'fail' : c.warn ? 'warn' : 'pass' };
}
