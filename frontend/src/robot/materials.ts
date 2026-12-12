import * as THREE from 'three';

export interface RobotMaterials {
  silverArmor: THREE.MeshPhysicalMaterial;
  silverMachined: THREE.MeshPhysicalMaterial;
  orangeAnodized: THREE.MeshPhysicalMaterial;
  slateSteel: THREE.MeshStandardMaterial;
  charcoalMatte: THREE.MeshStandardMaterial;
  gunmetalDark: THREE.MeshStandardMaterial;
  tireRubber: THREE.MeshStandardMaterial;
  treadRubber: THREE.MeshStandardMaterial;
  chromePolished: THREE.MeshPhysicalMaterial;
  springBlack: THREE.MeshStandardMaterial;
  lidarGlass: THREE.MeshPhysicalMaterial;
  cameraLens: THREE.MeshPhysicalMaterial;
  cableConduit: THREE.MeshStandardMaterial;
  brassFitting: THREE.MeshStandardMaterial;
  rubberPad: THREE.MeshStandardMaterial;
  headlightLens: THREE.MeshStandardMaterial;
  headlightBeam: THREE.MeshBasicMaterial;
  lidarLaserFan: THREE.MeshBasicMaterial;
  lidarEmitterRing: THREE.MeshBasicMaterial;
  statusBeacon: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function createBeamGradientTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
  grad.addColorStop(0.25, 'rgba(248, 252, 255, 0.11)');
  grad.addColorStop(0.65, 'rgba(240, 248, 255, 0.025)');
  grad.addColorStop(1, 'rgba(240, 248, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createScanFanTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const cx = 128;
  const cy = 128;
  // Subtle sweeping LiDAR optical fan wedge right around the sensor housing
  for (let i = 0; i < 40; i++) {
    const t = i / 40;
    const a0 = -0.68 * t;
    const a1 = -0.68 * (t + 1 / 40);
    const alpha = (1 - t) * 0.22;
    const grad = ctx.createRadialGradient(cx, cy, 24, cx, cy, 124);
    grad.addColorStop(0, `rgba(180, 228, 255, ${alpha * 1.1})`);
    grad.addColorStop(0.55, `rgba(135, 205, 255, ${alpha * 0.5})`);
    grad.addColorStop(1, 'rgba(135, 205, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 124, a1, a0);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBrushedMetalMap(
  width = 256,
  height = 256,
  horizontal = true,
  contrast = 26,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, width, height);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 1600; i++) {
    const shade = 128 + Math.round((rand() - 0.5) * contrast * 2);
    ctx.strokeStyle = `rgb(${shade},${shade},${shade})`;
    ctx.lineWidth = 0.6 + rand() * 1.1;
    ctx.beginPath();
    if (horizontal) {
      const y = rand() * height;
      const x0 = rand() * width;
      const len = 25 + rand() * 140;
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + len, y);
    } else {
      const x = rand() * width;
      const y0 = rand() * height;
      const len = 25 + rand() * 140;
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + len);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function createMicroGrainMap(size = 256, intensity = 28): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  let seed = 48271;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < data.length; i += 4) {
    const v = 128 + Math.round((rand() - 0.5) * intensity * 2);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

export function createRobotMaterials(
  maxAnisotropy: number,
  isSoftwareGl: boolean,
): RobotMaterials {
  const brushedTex = createBrushedMetalMap(256, 256, true, 24);
  brushedTex.anisotropy = maxAnisotropy;

  const powderGrainTex = createMicroGrainMap(256, 26);
  powderGrainTex.anisotropy = maxAnisotropy;

  const rubberGrainTex = createMicroGrainMap(256, 36);
  rubberGrainTex.anisotropy = maxAnisotropy;

  const beamTex = createBeamGradientTexture();
  const scanFanTex = createScanFanTexture();

  const silverArmor = new THREE.MeshPhysicalMaterial({
    color: 0xd9dfe6,
    metalness: 0.72,
    roughness: 0.31,
    bumpMap: brushedTex,
    bumpScale: 0.0008,
    roughnessMap: brushedTex,
    clearcoat: 0.14,
    clearcoatRoughness: 0.35,
    anisotropy: isSoftwareGl ? 0 : 0.45,
  });

  const silverMachined = new THREE.MeshPhysicalMaterial({
    color: 0xc5ccd4,
    metalness: 0.85,
    roughness: 0.24,
    bumpMap: brushedTex,
    bumpScale: 0.0006,
    anisotropy: isSoftwareGl ? 0 : 0.6,
  });

  const orangeAnodized = new THREE.MeshPhysicalMaterial({
    color: 0xe66a14,
    metalness: 0.56,
    roughness: 0.27,
    bumpMap: brushedTex,
    bumpScale: 0.0005,
    clearcoat: 0.42,
    clearcoatRoughness: 0.2,
  });

  const slateSteel = new THREE.MeshStandardMaterial({
    color: 0x3f5266,
    metalness: 0.8,
    roughness: 0.36,
    bumpMap: brushedTex,
    bumpScale: 0.0007,
  });

  const charcoalMatte = new THREE.MeshStandardMaterial({
    color: 0x282c32,
    metalness: 0.24,
    roughness: 0.74,
    bumpMap: powderGrainTex,
    bumpScale: 0.0014,
  });

  const gunmetalDark = new THREE.MeshStandardMaterial({
    color: 0x1a1d22,
    metalness: 0.74,
    roughness: 0.38,
    bumpMap: powderGrainTex,
    bumpScale: 0.0009,
  });

  const tireRubber = new THREE.MeshStandardMaterial({
    color: 0x1f2225,
    metalness: 0.04,
    roughness: 0.85,
    bumpMap: rubberGrainTex,
    bumpScale: 0.002,
  });

  const treadRubber = new THREE.MeshStandardMaterial({
    color: 0x191b1e,
    metalness: 0.03,
    roughness: 0.9,
    bumpMap: rubberGrainTex,
    bumpScale: 0.0026,
  });

  const chromePolished = new THREE.MeshPhysicalMaterial({
    color: 0xf1f5f9,
    metalness: 0.98,
    roughness: 0.08,
    clearcoat: 0.3,
    clearcoatRoughness: 0.05,
  });

  const springBlack = new THREE.MeshStandardMaterial({
    color: 0x181a1e,
    metalness: 0.85,
    roughness: 0.22,
  });

  // Semi-transparent smoked optical dome so the spinning internal LiDAR rotor is clearly visible
  const lidarGlass = new THREE.MeshPhysicalMaterial({
    color: 0x061024,
    metalness: 0.15,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.58,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    iridescence: isSoftwareGl ? 0 : 0.35,
    iridescenceIOR: 1.35,
  });

  const cameraLens = new THREE.MeshPhysicalMaterial({
    color: 0x050b18,
    metalness: 0.1,
    roughness: 0.03,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.65,
    iridescence: isSoftwareGl ? 0 : 0.5,
  });

  const cableConduit = new THREE.MeshStandardMaterial({
    color: 0x191b1e,
    metalness: 0.12,
    roughness: 0.66,
    bumpMap: rubberGrainTex,
    bumpScale: 0.0014,
  });

  const brassFitting = new THREE.MeshStandardMaterial({
    color: 0xc9934c,
    metalness: 0.9,
    roughness: 0.24,
  });

  const rubberPad = new THREE.MeshStandardMaterial({
    color: 0x131518,
    metalness: 0.04,
    roughness: 0.88,
    bumpMap: rubberGrainTex,
    bumpScale: 0.0018,
  });

  const headlightLens = new THREE.MeshStandardMaterial({
    color: 0xf8fbff,
    emissive: 0xffffff,
    emissiveIntensity: 2.6,
    roughness: 0.1,
    metalness: 0.1,
  });

  const headlightBeam = new THREE.MeshBasicMaterial({
    map: beamTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  const lidarLaserFan = new THREE.MeshBasicMaterial({
    map: scanFanTex,
    color: 0xdff2ff,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const lidarEmitterRing = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
  });

  const statusBeacon = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x22c55e,
    emissiveIntensity: 2.5,
    roughness: 0.16,
    metalness: 0.12,
  });

  const allMaterials = [
    silverArmor,
    silverMachined,
    orangeAnodized,
    slateSteel,
    charcoalMatte,
    gunmetalDark,
    tireRubber,
    treadRubber,
    chromePolished,
    springBlack,
    lidarGlass,
    cameraLens,
    cableConduit,
    brassFitting,
    rubberPad,
    headlightLens,
    headlightBeam,
    lidarLaserFan,
    lidarEmitterRing,
    statusBeacon,
  ];

  const allTextures = [brushedTex, powderGrainTex, rubberGrainTex, beamTex, scanFanTex];

  return {
    silverArmor,
    silverMachined,
    orangeAnodized,
    slateSteel,
    charcoalMatte,
    gunmetalDark,
    tireRubber,
    treadRubber,
    chromePolished,
    springBlack,
    lidarGlass,
    cameraLens,
    cableConduit,
    brassFitting,
    rubberPad,
    headlightLens,
    headlightBeam,
    lidarLaserFan,
    lidarEmitterRing,
    statusBeacon,
    dispose: () => {
      allMaterials.forEach((m) => m.dispose());
      allTextures.forEach((t) => t.dispose());
    },
  };
}
