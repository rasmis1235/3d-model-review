# 3D Model Review

Free web tool for 3D artists. Upload a model (FBX or GLB) with its textures, pick the
target engine, platform and asset type, adjust the budget and requirements, and get a
list of what to fix — or "All rules passed".

Everything runs in the browser (three.js). Files never leave your computer, there is no
server and no cost.

## How to use

1. Pick **Engine** (Unreal, Unity, Web/glTF, other), **Platform** (mobile, PC/console,
   VR, web) and **Asset type** (building, prop, vehicle, weapon, character, tree…).
   The budget fills in with suggested numbers — change them to match your brief. If the
   measured size is far outside the chosen type, the report suggests a better type.
2. Set the **requirements**: LOD count, lighting (dynamic, static/baked, stationary, Lumen +
   Nanite), pivot (bottom centre, corner, front edge centre, named empty), texture set,
   collision, naming, exterior only, and under *More options*: reference size, max part length,
   texel density, skeleton, sockets, licence.
3. Drop the model, its texture files and (optional) screenshots, then **Review model**.
4. Fix the red and orange items (each has a "How to fix" line and a "Show in 3D"
   button), then review again. Download the report as Markdown, JSON or PDF.

## What it checks

| Area | Checks |
|---|---|
| File | format for the engine, binary FBX, no embedded textures, units, clean file name (warning only when the mesh names are fine), file size |
| Naming | no default names (Cube.001, pCube1, Material.001), _LOD# suffixes, optional engine prefixes (SM_, SK_, M_, T_, UCX_) |
| Budget / LODs | triangles per LOD, LOD count, every part has every LOD, LOD1 ≈ 50 % and LOD2 ≈ 20 % of LOD0, same bounds and height within 2 % (relaxed for Nanite) |
| Scale / pivot | real-world size for the type (names a parent / empty whose scale shrinks the model), reference size with your tolerance (default ±10 %), long side along X or Y, pivot (bottom centre / corner / inside / front edge centre / named empty), on the ground, transforms applied, parents / empties at scale 1, max part length (30 m default for buildings); tolerances follow the intended scale |
| Geometry | non-manifold edges (with Blender's count that includes open edges), zero-area and doubled faces, flipped winding, inside-out parts, loose bits, open edges, interior parts when exterior only |
| UV | UV0 present, ≤ 2 channels, UV0 overlaps (info), texel density; lightmap UV1 on every mesh and LOD, inside 0–1, 0 % overlap, padding at the lightmap resolution, ≥ 60 % used (static / stationary lighting) |
| Materials | material count for the whole asset, draw calls, transparency only where needed on mobile/VR/web |
| Textures | map type in the name, power of two, max size, PNG/TGA for data maps, unneeded alpha, flat or empty maps (an empty normal map fails), ORM really packed (R/G/B not the same image), unused alpha on any map, white glass, tangent-space normals + convention, complete texture sets (numbered maps grouped) |
| Collision | present, closed (no open edges), convex, simple, inside the model, no hull longer than the max part length, UCX_ names match (Unreal) |
| Skeleton | bone count or UE5 Mannequin bones, influences per vertex, required sockets |

Suggested budgets live in `js/presets.js`.

## Run locally

```
node serve.mjs
```

Open http://localhost:5173 (opening `index.html` from disk does not work: browsers block
ES modules on `file://`).

## Self-test

On the site, in the browser console:

```js
(await import('./tests/selftest.js')).run()
```

Builds clean synthetic assets (Unreal and Unity setups) that must pass every rule, then
breaks one thing at a time and checks the right rule fails.

## Files

- `index.html`, `css/style.css` — page
- `js/presets.js` — engines, platforms, asset types, suggested budgets
- `js/fbxmeta.js` — reads raw FBX (binary/ASCII, units, original names, node transforms and parents, embedded media)
- `js/loader.js` — loads FBX/GLB with the uploaded textures; keeps a lone top-level empty (anchor) instead of letting the loader swallow it
- `js/analyze.js` — geometry, LODs, UV rasterising, footprint, hull convexity
- `js/textures.js` — texture names, PNG headers, pixel stats
- `js/rules.js` — every rule with its fix text
- `js/viewer.js` — 3D preview and UV view
- `vendor/three` — three.js r187 (MIT)
