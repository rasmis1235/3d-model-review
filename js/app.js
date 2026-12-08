import { CATEGORIES, PLATFORMS, ENGINES, LIGHTING, FIXED, buildBudget, defaultRequirements, typesForSize } from './presets.js';
import { loadModel } from './loader.js';
import { collectFacts } from './analyze.js';
import { analyzeTexture, classifyImages, isImage } from './textures.js';
import { runRules, summarize, CATEGORY_LABELS } from './rules.js';
import { Viewer, drawUV } from './viewer.js';

const $ = (s) => document.querySelector(s);
const form = $('#reviewForm');
const files = [];
let viewer = null;
let current = null;

// ---------- form setup ----------
for (const [k, e] of Object.entries(ENGINES)) $('#engine').add(new Option(e.label, k));
for (const [k, p] of Object.entries(PLATFORMS)) $('#platform').add(new Option(p.label, k));
for (const [k, c] of Object.entries(CATEGORIES)) $('#category').add(new Option(c.label, k));
for (const [k, l] of Object.entries(LIGHTING)) $('#lighting').add(new Option(l.label, k));
const saved = JSON.parse(localStorage.getItem('mr.choice') || '{}');
form.engine.value = saved.engine || 'unreal';
form.platform.value = saved.platform || 'mobile';
form.category.value = saved.category || 'propMedium';

const BUDGET_FIELDS = ['lod0', 'lod1', 'lod2', 'lod3', 'materials', 'texMax', 'bones', 'fileMB'];
function applyPresets() {
  const b = buildBudget(form.category.value, form.platform.value);
  for (const f of BUDGET_FIELDS) form[f].value = b[f];
  const r = defaultRequirements(form.category.value, form.engine.value, form.platform.value);
  form.lods.value = String(r.lods);
  form.lighting.value = r.lighting;
  form.pivot.value = r.pivot;
  form.texSet.value = r.texSet;
  form.collision.checked = r.collision;
  form.naming.checked = r.naming;
  form.maxPartM.value = r.maxPartM;
  form.exteriorOnly.checked = r.exteriorOnly;
  syncVisibility();
  renderRuleBook();
  localStorage.setItem('mr.choice', JSON.stringify({ engine: form.engine.value, platform: form.platform.value, category: form.category.value }));
}
function syncVisibility() {
  const kind = CATEGORIES[form.category.value].kind;
  $('#lmWrap').style.visibility = LIGHTING[form.lighting.value].uv1 ? '' : 'hidden';
  // static meshes have no bones
  $('#bonesWrap').style.display = kind === 'character' ? '' : 'none';
  $('#extWrap').style.display = kind === 'building' ? '' : 'none';
  const piv = form.pivot.value;
  $('#pivotEmptyWrap').style.display = piv === 'empty' || piv === 'frontEdge' ? '' : 'none';
  $('#pivotHint').textContent = piv === 'empty' ? 'Required: an empty with this name at the ground (Z = 0).' : 'Optional: an empty with this name marking the front edge centre also counts.';
}
['engine', 'platform', 'category'].forEach((n) => form[n].addEventListener('change', applyPresets));
['lighting', 'pivot'].forEach((n) => form[n].addEventListener('change', () => { syncVisibility(); renderRuleBook(); }));
form.artist.value = localStorage.getItem('mr.artist') || '';
form.artist.addEventListener('change', () => localStorage.setItem('mr.artist', form.artist.value));

// ---------- files ----------
const drop = $('#drop');
const input = $('#fileInput');
$('#browse').addEventListener('click', (e) => { e.stopPropagation(); input.click(); });
drop.addEventListener('click', () => input.click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') input.click(); });
input.addEventListener('change', () => { addFiles([...input.files]); input.value = ''; });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });

function isModel(f) { return /\.(fbx|glb|gltf)$/i.test(f.name); }
function addFiles(list) {
  for (const f of list) {
    if (!isModel(f) && !isImage(f.name)) continue;
    const i = files.findIndex((x) => x.name === f.name);
    if (i >= 0) files.splice(i, 1);
    files.push(f);
  }
  const model = pickModel();
  if (model && !form.assetName.value) {
    form.assetName.value = model.name.replace(/\.[^.]+$/, '').replace(/^S[MK]M?_/, '').replace(/_LOD\d+$/i, '').replace(/[^A-Za-z0-9]/g, '');
  }
  renderFiles();
}
function pickModel() {
  const pref = ENGINES[form.engine.value].format === 'glb' ? /\.(glb|gltf)$/i : /\.fbx$/i;
  return files.find((f) => pref.test(f.name)) || files.find(isModel);
}
function renderFiles() {
  const ul = $('#fileList');
  ul.innerHTML = '';
  const { screenshots } = classifyImages(files);
  for (const f of files) {
    const li = document.createElement('li');
    const tag = isModel(f) ? (f === pickModel() ? 'model' : 'model (extra)') : screenshots.includes(f) ? 'screenshot' : 'texture';
    li.innerHTML = `<span>${esc(f.name)}</span><span><span class="tag">${tag} · ${(f.size / 1048576).toFixed(2)} MB</span> <button type="button" class="rm" title="Remove">✕</button></span>`;
    li.querySelector('.rm').onclick = () => { files.splice(files.indexOf(f), 1); renderFiles(); };
    ul.appendChild(li);
  }
  $('#runBtn').disabled = !pickModel();
}

// ---------- run ----------
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const model = pickModel();
  if (!model) return;
  const btn = $('#runBtn');
  btn.disabled = true;
  const status = (t) => { $('#status').textContent = t; };
  const started = Date.now();
  try {
    const fd = Object.fromEntries(new FormData(form));
    const budget = buildBudget(fd.category, fd.platform, Object.fromEntries(BUDGET_FIELDS.map((k) => [k, fd[k]])));
    const req = {
      lods: +fd.lods || 1, lighting: fd.lighting, pivot: fd.pivot, texSet: fd.texSet,
      normal: ENGINES[fd.engine].normal, collision: !!fd.collision, naming: !!fd.naming,
      screenshots: !!fd.screenshots, licence: !!fd.requireLicence,
      maxPartM: +fd.maxPartM || 0, texelDensity: +fd.texelDensity || 0, sockets: fd.sockets, skeleton: fd.skeleton,
      exteriorOnly: !!fd.exteriorOnly && CATEGORIES[fd.category].kind === 'building', pivotEmpty: (fd.pivotEmpty || '').trim(),
    };
    const opts = {
      assetName: fd.assetName, platform: fd.platform, engine: fd.engine, normalConvention: fd.normalConvention, licence: fd.licence,
      lightmapRes: +fd.lightmapRes || FIXED.lightmapRes, paddingPx: FIXED.uvPaddingPx,
      brief: { length: +fd.briefLength || 0, width: +fd.briefWidth || 0, height: +fd.briefHeight || 0, tol: +fd.briefTol || 0, longAxis: fd.longAxis || '' },
    };

    status('Loading model…');
    await tick();
    const others = files.filter((f) => f !== model);
    if (current?.loaded) current.loaded.dispose();
    const loaded = await loadModel(model, others);

    status('Measuring geometry, UVs and collision…');
    await tick();
    const facts = collectFacts(loaded, { fileName: model.name, fileSize: model.size, lightmapRes: opts.lightmapRes, paddingPx: opts.paddingPx, uv0Overlap: true });

    status('Checking textures…');
    const images = classifyImages(others);
    const tex = await Promise.all(images.textures.map(analyzeTexture));

    const results = runRules(facts, tex, images, budget, req, opts);
    const summary = summarize(results);
    current = { loaded, facts, tex, results, summary, budget, req, opts, fd, model, date: new Date() };

    if (!viewer) { $('#viewer').innerHTML = ''; viewer = new Viewer($('#viewer')); }
    viewer.show(loaded.scene, facts);
    setLodButtons(0);
    $('#wire').checked = false;
    fillUVSelect(facts, LIGHTING[req.lighting].uv1);
    renderReport();
    saveHistory();
    status(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    $('#report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    status('Could not read this file: ' + (err.message || err));
  } finally {
    btn.disabled = !pickModel();
  }
});
const tick = () => new Promise((r) => setTimeout(r, 30));

// ---------- viewer controls ----------
function setLodButtons(lod) { document.querySelectorAll('#lodSeg button').forEach((b) => b.classList.toggle('on', b.dataset.lod === String(lod))); }
$('#lodSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !viewer) return;
  const lod = b.dataset.lod === 'all' ? 'all' : +b.dataset.lod;
  viewer.setLod(lod); setLodButtons(lod);
});
$('#wire').addEventListener('change', (e) => viewer?.setWire(e.target.checked));
$('#coll').addEventListener('change', (e) => viewer?.setCollision(e.target.checked));

function fillUVSelect(facts, baked) {
  const key = baked ? 'uv1' : 'uv0';
  $('#uvTitle').textContent = baked ? 'Lightmap UV (UV1)' : 'Texture UV (UV0)';
  const sel = $('#uvMesh');
  sel.innerHTML = '';
  const withUV = facts.render.filter((m) => m[key]);
  if (!withUV.length) { sel.add(new Option('No UV found', '')); const c = $('#uvCanvas'); c.getContext('2d').clearRect(0, 0, c.width, c.height); return; }
  withUV.forEach((m, i) => sel.add(new Option(`${m.name} — ${(m[key].overlapPct * 100).toFixed(1)}% overlap`, i)));
  const score = (m) => m[key].overlapPx * 10 + m[key].paddingPx;
  let worst = 0;
  withUV.forEach((m, i) => { if (score(m) > score(withUV[worst])) worst = i; });
  sel.value = worst;
  sel.onchange = () => drawUV($('#uvCanvas'), withUV[+sel.value][key]);
  drawUV($('#uvCanvas'), withUV[worst][key]);
}

// ---------- report ----------
function renderReport() {
  const { facts, results, summary, budget, model, tex } = current;
  const el = $('#report');
  el.hidden = false;
  const v = summary.verdict;
  const head = v === 'pass'
    ? ['✅', 'All rules passed', 'Ready to import. Still look at it in the engine on the target device.']
    : v === 'warn'
      ? ['⚠️', 'Passed with warnings', `${summary.counts.warn} thing(s) should be improved.`]
      : ['❌', 'Needs fixes', `${summary.counts.fail} rule(s) failed${summary.counts.warn ? `, ${summary.counts.warn} warning(s)` : ''}. Fix them and review again.`];
  const L = facts.lods;
  const metric = (label, val, bad) => `<div class="metric ${bad ? 'bad' : ''}"><b>${val}</b><span>${label}</span></div>`;
  const size = facts.bbox.isEmpty() ? null : facts.bbox.getSize(facts.bbox.min.clone());
  const texMB = tex.reduce((s, t) => s + (t.width || 0) * (t.height || 0) * 4 * 1.33, 0) / 1048576;
  const lodMetric = (i, cap) => metric(`LOD${i} tris${cap ? ' / ' + n(cap) : ''}`, L[i] ? n(L[i].tris) : '—', L[i] && cap && L[i].tris > cap);

  // asset type looks wrong for the measured size → offer to switch
  let suggest = '';
  if (size) {
    const largest = Math.max(size.x, size.y, size.z);
    const C = budget.cat;
    if (C.kind !== 'character' && (largest > C.size[1] * 1.5 || largest < C.size[0] / 1.5)) {
      const fits = typesForSize(largest);
      if (fits.length) {
        const k = fits[0];
        suggest = `<div class="suggest">📐 This model is <b>${r1(largest)} m</b>, outside ${C.size[0]}–${C.size[1]} m for “${esc(C.label)}”. It looks like a <b>${esc(CATEGORIES[k].label)}</b>${fits.length > 1 ? ` (or ${fits.slice(1, 4).map((x) => esc(CATEGORIES[x].label)).join(', ')})` : ''}. Size and triangle results below use the wrong budget.
          <button type="button" class="btn" id="switchType" data-k="${k}">Switch type and review again</button></div>`;
      }
    }
  }

  let html = suggest + `
    <div class="verdict ${v}"><div class="big">${head[0]}</div><div><h2>${head[1]}</h2><p>${head[2]}</p></div></div>
    <div class="metrics">
      ${lodMetric(0, budget.lod0)}${lodMetric(1, budget.lod1)}${lodMetric(2, budget.lod2)}${L[3] ? lodMetric(3, budget.lod3) : ''}
      ${metric('Materials', L[0] ? L[0].materials.size : '—')}
      ${metric('Size W × D × H', size ? `${r1(size.x)} × ${r1(size.z)} × ${r1(size.y)} m` : '—')}
      ${metric('Meshes / collision', `${facts.render.length} / ${facts.collision.length}`)}
      ${metric('Textures (GPU est.)', `${tex.length} · ${texMB.toFixed(1)} MB`)}
    </div>
    <div class="report-actions">
      <button id="onlyIssues" class="on">Show issues only</button>
      <button id="copyMd">Copy report</button>
      <button id="dlMd">Download report (.md)</button>
      <button id="dlJson">Download JSON</button>
      <button id="print">Print / PDF</button>
    </div>
    <div id="cats" class="hide-ok">`;
  for (const [key, label] of CATEGORY_LABELS) {
    const rs = results.filter((r) => r.cat === key);
    if (!rs.length) continue;
    const f = rs.filter((r) => r.status === 'fail').length, w = rs.filter((r) => r.status === 'warn').length;
    html += `<div class="cat ${f || w ? '' : 'all-ok'}"><h3>${label} <span class="cnt">${f ? f + ' failed · ' : ''}${w ? w + ' warning · ' : ''}${rs.filter((r) => r.status === 'pass').length} passed</span></h3>`;
    for (const r of rs) {
      const icon = { pass: '✓', fail: '✕', warn: '!', info: 'i', skip: '–' }[r.status];
      const showFix = (r.status === 'fail' || r.status === 'warn') && r.fix;
      html += `<div class="rule ${r.status}"><div class="ic">${icon}</div>
        <div><div class="t">${esc(r.title)}<span class="id">${r.id}</span></div>
          ${r.detail ? `<div class="d">${esc(r.detail)}</div>` : ''}
          ${showFix ? `<div class="fix">How to fix: ${esc(r.fix)}</div>` : ''}</div>
        <div>${r.targets?.length && r.status !== 'pass' ? `<button class="btn show" data-id="${r.id}">Show in 3D</button>` : ''}</div></div>`;
    }
    html += '</div>';
  }
  el.innerHTML = html + '</div>';

  $('#switchType')?.addEventListener('click', (e) => {
    form.category.value = e.target.dataset.k;
    applyPresets();
    form.requestSubmit();
  });
  $('#onlyIssues').onclick = (e) => { $('#cats').classList.toggle('hide-ok'); e.target.classList.toggle('on'); };
  $('#copyMd').onclick = async (e) => { await navigator.clipboard.writeText(toMarkdown()); flash(e.target, 'Copied ✓'); };
  $('#dlMd').onclick = () => download(`${base(model.name)}_review.md`, toMarkdown(), 'text/markdown');
  $('#dlJson').onclick = () => download(`${base(model.name)}_review.json`, JSON.stringify(toJson(), null, 2), 'application/json');
  $('#print').onclick = () => window.print();
  el.querySelectorAll('.show').forEach((b) => b.onclick = () => {
    const r = results.find((x) => x.id === b.dataset.id);
    const lod = viewer.highlight(r.targets);
    if (lod !== null && lod !== undefined) setLodButtons(lod);
    $('#viewer').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

function toJson() {
  const { results, summary, budget, req, fd, model, date, facts } = current;
  const { cat, ...b } = budget;
  return {
    tool: '3D Model Review', date: date.toISOString(), file: model.name, artist: fd.artist || undefined, asset: fd.assetName || undefined,
    engine: ENGINES[fd.engine].label, platform: PLATFORMS[fd.platform].label, type: cat.label, licence: fd.licence || undefined,
    budget: b, requirements: req, verdict: summary.verdict, counts: summary.counts,
    tris: Object.fromEntries(Object.entries(facts.lods).map(([k, v]) => ['LOD' + k, v.tris])),
    results: results.map(({ cat: c, id, title, status, detail, fix }) => ({ cat: c, id, title, status, detail, fix })),
  };
}

function toMarkdown() {
  const j = toJson();
  const icon = { pass: '✅', fail: '❌', warn: '⚠️', info: 'ℹ️', skip: '➖' };
  const verdict = { pass: '✅ ALL RULES PASSED', warn: '⚠️ PASSED WITH WARNINGS', fail: '❌ NEEDS FIXES' }[j.verdict];
  let s = `# Model review — ${j.file}\n\n**${verdict}** · ${j.counts.fail} failed · ${j.counts.warn} warnings · ${j.counts.pass} passed\n\n`;
  s += `- Asset: ${j.asset || '—'} (${j.type})\n- Engine / platform: ${j.engine} · ${j.platform}\n${j.artist ? `- Artist: ${j.artist}\n` : ''}${j.licence ? `- Source / licence: ${j.licence}\n` : ''}- Date: ${j.date.slice(0, 16).replace('T', ' ')}\n`;
  s += `- Triangles: ${Object.entries(j.tris).map(([k, v]) => `${k} ${v.toLocaleString('en-US')}`).join(' · ')} (budget ${[j.budget.lod0, j.budget.lod1, j.budget.lod2, j.budget.lod3].filter(Boolean).join(' / ')})\n\n`;
  const issues = j.results.filter((r) => r.status === 'fail' || r.status === 'warn');
  if (issues.length) {
    s += `## To fix\n\n`;
    for (const r of issues) s += `- ${icon[r.status]} **${r.title}**${r.detail ? ' — ' + r.detail : ''}\n  - Fix: ${r.fix}\n`;
    s += '\n';
  }
  const notes = j.results.filter((r) => r.status === 'info');
  if (notes.length) { s += `## Notes\n\n`; for (const r of notes) s += `- ${r.title}: ${r.detail}\n`; s += '\n'; }
  s += `## Passed\n\n${j.results.filter((r) => r.status === 'pass').map((r) => `- ${r.title}`).join('\n')}\n`;
  return s;
}

// ---------- history ----------
function saveHistory() {
  const h = JSON.parse(localStorage.getItem('mr.history') || '[]');
  h.unshift({ file: current.model.name, verdict: current.summary.verdict, c: current.summary.counts, date: current.date.toISOString(), platform: current.fd.platform, engine: current.fd.engine });
  localStorage.setItem('mr.history', JSON.stringify(h.slice(0, 30)));
  renderHistory();
}
function renderHistory() {
  const h = JSON.parse(localStorage.getItem('mr.history') || '[]');
  $('#history').innerHTML = h.length ? h.map((x) => `<li><span class="v ${x.verdict}">${x.verdict.toUpperCase()}</span><span>${esc(x.file)}</span><span style="color:var(--muted)">${x.c.fail} fail · ${x.c.warn} warn · ${ENGINES[x.engine]?.label || ''} · ${PLATFORMS[x.platform]?.label || ''} · ${x.date.slice(0, 16).replace('T', ' ')}</span></li>`).join('') : '<li style="color:var(--muted)">No reviews yet.</li>';
}
renderHistory();

// ---------- what is checked ----------
function renderRuleBook() {
  const E = ENGINES[form.engine.value];
  const rows = [
    ['File', `${E.format === 'glb' ? 'GLB / glTF' : 'Binary FBX'}, no embedded textures, ${E.units ? (E.units === 'cm' ? 'centimetres' : 'metres') : 'consistent units'}, clean file name.`],
    ['Naming', `No default names (Cube.001, pCube1, Material.001). LOD meshes end with _LOD0, _LOD1…${E.prefixes ? ' Optional engine prefixes: SM_ / SK_ / M_ / T_ / UCX_.' : ''}`],
    ['Budget & LODs', 'Triangles per LOD within your budget, every part has every LOD, LOD1 ≈ 50% (45–55%) and LOD2 ≈ 20% (15–25%) of LOD0, same bounds and height within 2%.'],
    ['Scale & pivot', 'Real-world size for the asset type (suggests another type when far off), optional reference size (±10%), max part length, pivot where you chose (bottom centre, corner, front edge centre, named empty), transforms applied, no negative scale.'],
    ['Geometry', 'No non-manifold edges, zero-area or doubled faces, flipped or inside-out normals, loose bits.'],
    ['UV', `UV0 on every mesh, max 2 channels, no accidental overlaps.${LIGHTING[form.lighting.value].uv1 ? ` Lightmap UV1 on every mesh and LOD: inside 0–1, 0% overlap, ≥ 2 px padding at the lightmap resolution, ≥ ${FIXED.lightmapCoverage * 100}% of the square used.` : ''}${LIGHTING[form.lighting.value].nanite ? ' Nanite: no lightmap UV, LODs optional.' : ''} UV0 overlaps are reported as info (fine for tiling / atlases).`],
    ['Materials', 'Material count for the whole asset, real names, transparency only where needed on mobile / VR / web.'],
    ['Textures', 'Map type in the file name, power-of-two, max size, PNG/TGA for data maps, no unneeded alpha, no flat maps, tangent-space normals in the right convention, complete texture sets.'],
    ['Collision', 'Present when required, convex, simple, inside the model, no hull longer than the max part length.'],
    ['Skeleton', 'Bone count or UE5 Mannequin bone names, max influences per vertex, required sockets.'],
  ];
  $('#ruleBook').innerHTML = `<p style="color:var(--muted)">Budgets are suggestions for the chosen platform and asset type — edit them to match your brief.</p><table><tr><th>Area</th><th>Checks</th></tr>${rows.map(([a, r]) => `<tr><td>${a}</td><td>${esc(r)}</td></tr>`).join('')}</table>`;
}

// ---------- utils ----------
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function n(x) { return Math.round(x).toLocaleString('en-US'); }
function r1(x) { return Math.round(x * 10) / 10; }
function base(name) { return name.replace(/\.[^.]+$/, ''); }
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function flash(btn, text) { const t = btn.textContent; btn.textContent = text; setTimeout(() => (btn.textContent = t), 1500); }

applyPresets();

// test hook
window.__review = { addFiles, get current() { return current; } };
