// Presets: target engine, target platform, asset category and default requirements.
// Every number is a starting point; the artist can change all of them in the form.

// kind: building | prop | character | weapon | vehicle | foliage | kit
// tris: LOD0..LOD3 for MOBILE. mats: max material slots. tex: max texture px on mobile.
// size: [min, max] largest dimension in metres (sanity check). pivot / collision / lods: defaults.
export const CATEGORIES = {
  buildingLarge: { label: 'Building — large', kind: 'building', tris: [12000, 6000, 2400, 1200], mats: 3, tex: 1024, size: [3, 150], pivot: 'bottomCentre', collision: true, lods: 3 },
  buildingSmall: { label: 'Building — small / house', kind: 'building', tris: [6000, 3000, 1200, 600], mats: 3, tex: 1024, size: [2, 40], pivot: 'bottomCentre', collision: true, lods: 3 },
  interior:      { label: 'Building interior (separate piece)', kind: 'building', tris: [6000, 3000, 1200], mats: 3, tex: 1024, size: [2, 60], pivot: 'bottomCentre', collision: true, lods: 3 },
  kit:           { label: 'Modular kit piece (wall, floor, road…)', kind: 'kit', tris: [2000, 1000, 400], mats: 2, tex: 1024, size: [0.1, 40], pivot: 'corner', collision: true, lods: 3 },
  propSmall:     { label: 'Prop — small (< 1.5 m)', kind: 'prop', tris: [2000, 1000, 400], mats: 2, tex: 1024, size: [0.02, 1.5], pivot: 'bottomCentre', collision: false, lods: 3 },
  propMedium:    { label: 'Prop — medium (furniture, crates…)', kind: 'prop', tris: [4000, 2000, 800], mats: 2, tex: 1024, size: [0.3, 5], pivot: 'bottomCentre', collision: true, lods: 3 },
  propLarge:     { label: 'Prop — large (container, kiosk…)', kind: 'prop', tris: [8000, 4000, 1600], mats: 3, tex: 1024, size: [2, 30], pivot: 'bottomCentre', collision: true, lods: 3 },
  rock:          { label: 'Rock / terrain feature', kind: 'prop', tris: [2000, 1000, 400], mats: 1, tex: 1024, size: [0.1, 30], pivot: 'bottomCentre', collision: true, lods: 3 },
  vehicle:       { label: 'Vehicle (incl. wheels)', kind: 'vehicle', tris: [15000, 5000, 1500], mats: 4, tex: 2048, size: [1.5, 15], pivot: 'bottomCentre', collision: true, lods: 3 },
  weapon:        { label: 'Weapon / hand-held item', kind: 'weapon', tris: [10000, 3000, 1200], mats: 2, tex: 2048, size: [0.1, 2], pivot: 'inside', collision: false, lods: 3 },
  character:     { label: 'Character (skeletal)', kind: 'character', tris: [15000, 6000, 2000, 600], mats: 3, tex: 2048, size: [0.3, 3], pivot: 'bottomCentre', collision: false, lods: 4 },
  tree:          { label: 'Tree', kind: 'foliage', tris: [3000, 1500, 600], mats: 2, tex: 1024, size: [1, 40], pivot: 'bottomCentre', collision: false, lods: 3 },
  plant:         { label: 'Plant / shrub / grass', kind: 'foliage', tris: [600, 300, 120], mats: 1, tex: 1024, size: [0.03, 3], pivot: 'bottomCentre', collision: false, lods: 2 },
};

export const PLATFORMS = {
  mobile: { label: 'Mobile (Android / iOS)', triScale: 1,    texScale: 1, matsAdd: 0,  bones: 75,  influences: 4, fileMB: 30 },
  pc:     { label: 'PC / Console',           triScale: 3,    texScale: 2, matsAdd: 2,  bones: 150, influences: 8, fileMB: 150 },
  vr:     { label: 'VR (standalone headset)', triScale: 0.75, texScale: 1, matsAdd: -1, bones: 60,  influences: 4, fileMB: 30 },
  web:    { label: 'Web (WebGL / three.js)', triScale: 0.75, texScale: 1, matsAdd: -1, bones: 60,  influences: 4, fileMB: 10 },
};

// Engine conventions
export const ENGINES = {
  unreal: { label: 'Unreal Engine', format: 'fbx', units: 'cm', normal: 'directx', meshPrefix: 'SM_', skelPrefix: 'SK_', prefixes: true, collisionPrefix: 'UCX_' },
  unity:  { label: 'Unity', format: 'fbx', units: 'm', normal: 'opengl', meshPrefix: '', skelPrefix: '', prefixes: false, collisionPrefix: 'COL_' },
  web:    { label: 'Web / glTF (three.js, Babylon…)', format: 'glb', units: 'm', normal: 'opengl', meshPrefix: '', skelPrefix: '', prefixes: false, collisionPrefix: 'COL_' },
  other:  { label: 'Other / not sure', format: null, units: null, normal: null, meshPrefix: '', skelPrefix: '', prefixes: false, collisionPrefix: 'UCX_' },
};

export const FIXED = {
  lod1Ratio: [0.4, 0.6],
  lod2Ratio: [0.12, 0.3],
  lodOutlineTol: 0.05,
  briefTol: 0.10,
  groundTolCm: 2,
  uvPaddingPx: 2,
  lightmapRes: 256,
  gridCm: 50,
};

// UE5 Mannequin core bones (public Epic skeleton)
export const MANNEQUIN_CORE = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r',
  'ik_foot_root', 'ik_foot_l', 'ik_foot_r', 'ik_hand_root', 'ik_hand_gun', 'ik_hand_l', 'ik_hand_r'];
export const MANNEQUIN_FAMILY = /^(root|pelvis|spine_0\d|neck_0\d|head|clavicle_[lr]|upperarm_|lowerarm_|hand_[lr]|thigh_|calf_|foot_[lr]|ball_[lr]|(index|middle|ring|pinky|thumb)_|ik_|weapon_|interaction|center_of_mass)|_twist_|corrective/;

// Budget numbers that can be edited in the form
export function buildBudget(categoryKey, platformKey, overrides = {}) {
  const c = CATEGORIES[categoryKey];
  const p = PLATFORMS[platformKey];
  const round = (n) => (n < 1000 ? Math.round(n / 10) * 10 : Math.round(n / 100) * 100);
  const b = {
    category: categoryKey,
    cat: c,
    platform: platformKey,
    kind: c.kind,
    lod0: round(c.tris[0] * p.triScale),
    lod1: round(c.tris[1] * p.triScale),
    lod2: round(c.tris[2] * p.triScale),
    lod3: c.tris[3] ? round(c.tris[3] * p.triScale) : '',
    materials: Math.max(1, c.mats + p.matsAdd),
    texMax: Math.min(8192, c.tex * p.texScale),
    bones: p.bones,
    influences: p.influences,
    fileMB: p.fileMB,
  };
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== '' && v != null && !Number.isNaN(Number(v))) b[k] = Number(v);
  }
  return b;
}

// Default requirement choices for a category / engine / platform
export function defaultRequirements(categoryKey, engineKey, platformKey) {
  const c = CATEGORIES[categoryKey];
  const e = ENGINES[engineKey];
  return {
    lighting: 'dynamic',
    lods: platformKey === 'web' ? 1 : c.lods,
    collision: c.collision && engineKey !== 'web',
    pivot: c.pivot,
    naming: e.prefixes,
    texSet: engineKey === 'unreal' ? 'orm' : 'any',
    normal: e.normal || '',
    maxPartM: '',
    texelDensity: '',
    sockets: '',
    skeleton: 'any',
    licence: false,
    screenshots: false,
  };
}
