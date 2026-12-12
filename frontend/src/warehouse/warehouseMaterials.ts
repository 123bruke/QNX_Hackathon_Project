import * as THREE from 'three';

export interface WarehouseMaterials {
  concreteFloor: THREE.MeshStandardMaterial;
  cmuWall: THREE.MeshStandardMaterial;
  ribbedMetalWall: THREE.MeshStandardMaterial;
  steelFrameWhite: THREE.MeshStandardMaterial;
  steelGalvanized: THREE.MeshStandardMaterial;
  doorGreySteel: THREE.MeshStandardMaterial;
  butcherBlockWood: THREE.MeshStandardMaterial;
  palletWood: THREE.MeshStandardMaterial;
  cardboard: THREE.MeshStandardMaterial;
  cardboardDark: THREE.MeshStandardMaterial;
  shrinkWrap: THREE.MeshPhysicalMaterial;
  foamRollWhite: THREE.MeshStandardMaterial;
  binBlue: THREE.MeshStandardMaterial;
  binGrey: THREE.MeshStandardMaterial;
  tapeRed: THREE.MeshStandardMaterial;
  safetyYellow: THREE.MeshStandardMaterial;
  highBayDome: THREE.MeshStandardMaterial;
  highBayEmitter: THREE.MeshStandardMaterial;
  floorLinePaint: THREE.MeshStandardMaterial;
  exteriorApron: THREE.MeshStandardMaterial;
  securityBody: THREE.MeshStandardMaterial;
  securityDomeGlass: THREE.MeshPhysicalMaterial;
  dispose: () => void;
}

function createConcreteFloorTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#bab8b2';
  ctx.fillRect(0, 0, size, size);

  let seed = 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Subtle troweled concrete mottling
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 18 + rand() * 85;
    const v = 176 + Math.round((rand() - 0.5) * 26);
    const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, `rgba(${v},${v - 1},${v - 4},0.18)`);
    grad.addColorStop(1, `rgba(${v},${v - 1},${v - 4},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Control saw-cut slab expansion joints (4x4 tile)
  ctx.strokeStyle = 'rgba(92, 91, 86, 0.45)';
  ctx.lineWidth = 2.5;
  const step = size / 4;
  for (let i = 0; i <= 4; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2.5);
  return tex;
}

function createCmuBlockTextures(): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = w;
  colorCanvas.height = h;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d')!;

  // White painted CMU block background & raised face
  cCtx.fillStyle = '#eff0ec';
  cCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#d8d8d8';
  bCtx.fillRect(0, 0, w, h);

  const rows = 12;
  const cols = 6;
  const rowH = h / rows;
  const colW = w / cols;

  let seed = 4421;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offset;
      const shade = 236 + Math.round((rand() - 0.5) * 10);
      cCtx.fillStyle = `rgb(${shade},${shade + 1},${shade - 1})`;
      cCtx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
    }
  }

  // Subtle recessed mortar lines
  cCtx.strokeStyle = '#c5c7c1';
  cCtx.lineWidth = 2.8;
  bCtx.strokeStyle = '#555555';
  bCtx.lineWidth = 3.2;

  for (let r = 0; r <= rows; r++) {
    const y = r * rowH;
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.lineTo(w, y);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(w, y);
    bCtx.stroke();

    if (r < rows) {
      const offset = (r % 2) * (colW * 0.5);
      for (let c = 0; c <= cols; c++) {
        const x = (c * colW + offset) % w;
        cCtx.beginPath();
        cCtx.moveTo(x, y);
        cCtx.lineTo(x, y + rowH);
        cCtx.stroke();
        bCtx.beginPath();
        bCtx.moveTo(x, y);
        bCtx.lineTo(x, y + rowH);
        bCtx.stroke();
      }
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(5, 2);

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(5, 2);

  return { map, bump };
}

function createRibbedMetalTextures(): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = w;
  cCanvas.height = h;
  const cCtx = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = w;
  bCanvas.height = h;
  const bCtx = bCanvas.getContext('2d')!;

  const ribs = 16;
  const ribW = w / ribs;
  for (let i = 0; i < ribs; i++) {
    const x = i * ribW;
    const grad = cCtx.createLinearGradient(x, 0, x + ribW, 0);
    grad.addColorStop(0, '#e5e9ee');
    grad.addColorStop(0.25, '#f2f4f7');
    grad.addColorStop(0.5, '#d7dce3');
    grad.addColorStop(0.75, '#f0f3f6');
    grad.addColorStop(1, '#e5e9ee');
    cCtx.fillStyle = grad;
    cCtx.fillRect(x, 0, ribW, h);

    const bGrad = bCtx.createLinearGradient(x, 0, x + ribW, 0);
    bGrad.addColorStop(0, '#888888');
    bGrad.addColorStop(0.25, '#ededed');
    bGrad.addColorStop(0.5, '#555555');
    bGrad.addColorStop(0.75, '#ededed');
    bGrad.addColorStop(1, '#888888');
    bCtx.fillStyle = bGrad;
    bCtx.fillRect(x, 0, ribW, h);
  }

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(8, 2);

  const bump = new THREE.CanvasTexture(bCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(8, 2);

  return { map, bump };
}

function createCardboardTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#b48b5c';
  ctx.fillRect(0, 0, size, size);

  let seed = 7731;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 650; i++) {
    const y = rand() * size;
    const alpha = 0.08 + rand() * 0.1;
    ctx.strokeStyle = rand() > 0.5 ? `rgba(92,62,32,${alpha})` : `rgba(205,172,126,${alpha})`;
    ctx.lineWidth = 1 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  // Subtle center packing seam
  ctx.fillStyle = 'rgba(130, 96, 58, 0.25)';
  ctx.fillRect(0, size * 0.48, size, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createWarehouseMaterials(
  maxAnisotropy: number,
  isSoftwareGl: boolean,
): WarehouseMaterials {
  const floorMap = createConcreteFloorTexture();
  floorMap.anisotropy = maxAnisotropy;

  const cmu = createCmuBlockTextures();
  cmu.map.anisotropy = maxAnisotropy;
  cmu.bump.anisotropy = maxAnisotropy;

  const ribbed = createRibbedMetalTextures();
  ribbed.map.anisotropy = maxAnisotropy;
  ribbed.bump.anisotropy = maxAnisotropy;

  const cardboardMap = createCardboardTexture();
  cardboardMap.anisotropy = maxAnisotropy;

  const concreteFloor = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: floorMap,
    roughness: 0.72,
    metalness: 0.06,
  });

  const cmuWall = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: cmu.map,
    bumpMap: cmu.bump,
    bumpScale: 0.008,
    roughness: 0.88,
    metalness: 0.02,
  });

  const ribbedMetalWall = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ribbed.map,
    bumpMap: ribbed.bump,
    bumpScale: 0.012,
    roughness: 0.52,
    metalness: 0.22,
  });

  const steelFrameWhite = new THREE.MeshStandardMaterial({
    color: 0xe6eaee,
    roughness: 0.42,
    metalness: 0.48,
  });

  const steelGalvanized = new THREE.MeshStandardMaterial({
    color: 0xbac2cb,
    roughness: 0.36,
    metalness: 0.72,
  });

  const doorGreySteel = new THREE.MeshStandardMaterial({
    color: 0x89919b,
    roughness: 0.48,
    metalness: 0.45,
  });

  const butcherBlockWood = new THREE.MeshStandardMaterial({
    color: 0xcba678,
    roughness: 0.62,
    metalness: 0.04,
  });

  const palletWood = new THREE.MeshStandardMaterial({
    color: 0xb79060,
    roughness: 0.86,
    metalness: 0.02,
  });

  const cardboard = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: cardboardMap,
    roughness: 0.84,
    metalness: 0.02,
  });

  const cardboardDark = new THREE.MeshStandardMaterial({
    color: 0x997349,
    map: cardboardMap,
    roughness: 0.88,
    metalness: 0.02,
  });

  const shrinkWrap = new THREE.MeshPhysicalMaterial({
    color: 0xeaf0f5,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.75,
    clearcoatRoughness: 0.16,
  });

  const foamRollWhite = new THREE.MeshStandardMaterial({
    color: 0xf1f4f7,
    roughness: 0.68,
    metalness: 0.02,
  });

  const binBlue = new THREE.MeshStandardMaterial({
    color: 0x1b5ec7,
    roughness: 0.42,
    metalness: 0.06,
  });

  const binGrey = new THREE.MeshStandardMaterial({
    color: 0x6c7480,
    roughness: 0.48,
    metalness: 0.08,
  });

  const tapeRed = new THREE.MeshStandardMaterial({
    color: 0xc6332e,
    roughness: 0.38,
    metalness: 0.28,
  });

  const safetyYellow = new THREE.MeshStandardMaterial({
    color: 0xe6ad14,
    roughness: 0.36,
    metalness: 0.24,
  });

  const highBayDome = new THREE.MeshStandardMaterial({
    color: 0xcdd4dc,
    roughness: 0.34,
    metalness: 0.65,
  });

  const highBayEmitter = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xf8fbff,
    emissiveIntensity: 2.2,
    roughness: 0.2,
    metalness: 0.05,
  });

  const floorLinePaint = new THREE.MeshStandardMaterial({
    color: 0xe8eae4,
    roughness: 0.78,
    metalness: 0.02,
    transparent: true,
    opacity: 0.78,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const exteriorApron = new THREE.MeshStandardMaterial({
    color: 0xd5d4cf,
    roughness: 0.84,
    metalness: 0.03,
  });

  const securityBody = new THREE.MeshStandardMaterial({
    color: 0x20242c,
    roughness: 0.36,
    metalness: 0.55,
  });

  const securityDomeGlass = new THREE.MeshPhysicalMaterial({
    color: 0x0b1322,
    roughness: 0.08,
    metalness: 0.1,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
    iridescence: isSoftwareGl ? 0 : 0.3,
  });

  const textures = [
    floorMap,
    cmu.map,
    cmu.bump,
    ribbed.map,
    ribbed.bump,
    cardboardMap,
  ];
  const mats = [
    concreteFloor,
    cmuWall,
    ribbedMetalWall,
    steelFrameWhite,
    steelGalvanized,
    doorGreySteel,
    butcherBlockWood,
    palletWood,
    cardboard,
    cardboardDark,
    shrinkWrap,
    foamRollWhite,
    binBlue,
    binGrey,
    tapeRed,
    safetyYellow,
    highBayDome,
    highBayEmitter,
    floorLinePaint,
    exteriorApron,
    securityBody,
    securityDomeGlass,
  ];

  return {
    concreteFloor,
    cmuWall,
    ribbedMetalWall,
    steelFrameWhite,
    steelGalvanized,
    doorGreySteel,
    butcherBlockWood,
    palletWood,
    cardboard,
    cardboardDark,
    shrinkWrap,
    foamRollWhite,
    binBlue,
    binGrey,
    tapeRed,
    safetyYellow,
    highBayDome,
    highBayEmitter,
    floorLinePaint,
    exteriorApron,
    securityBody,
    securityDomeGlass,
    dispose: () => {
      mats.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
