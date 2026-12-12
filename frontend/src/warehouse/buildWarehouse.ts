import * as THREE from 'three';
import {
  BALL_RADIUS,
  BallState,
  FLOOR_HOLES,
  HOLE_OUTER_RADIUS,
  HOLE_PIT_RADIUS,
  TOTAL_BALL_COUNT,
} from './ballsAndHoles';
import { CHARGING_STATION } from '../robot/batteryAndCharging';
import {
  BALL_COLLECTION_BIN,
  BOX_DROP_ZONES,
  MovableBoxState,
} from './boxesAndBin';
import {
  HIGH_BAY_LIGHTS,
  INTERIOR_COLUMNS,
  PALLET_STACKS,
  RACK_SPECS,
  RackSpec,
  TABLE_SPECS,
  TableSpec,
  WAREHOUSE_DIMS,
} from './facilityLayout';
import { TrailPoint } from './navigation';
import {
  createWarehouseMaterials,
  WarehouseMaterials,
} from './warehouseMaterials';

export interface BuiltWarehouse {
  group: THREE.Group;
  materials: WarehouseMaterials;
  securityCam: THREE.PerspectiveCamera;
  setRoomLightsOn: (on: boolean) => void;
  setSecurityPanTilt: (pan: number, tilt: number) => void;
  updateDashedTrail: (trail: TrailPoint[]) => void;
  syncBalls: (balls: BallState[]) => void;
  syncBoxes: (boxes: MovableBoxState[]) => void;
  setChargingStationState: (charging: boolean, full: boolean) => void;
  dispose: () => void;
}

function buildWallPanel(
  w: number,
  h: number,
  depth: number,
  mat: THREE.Material,
): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), mat);
}

function buildHColumn(height: number, mat: THREE.Material): THREE.Group {
  const col = new THREE.Group();
  const flangeGeo = new THREE.BoxGeometry(0.18, height, 0.022);
  const webGeo = new THREE.BoxGeometry(0.022, height, 0.14);

  const f1 = new THREE.Mesh(flangeGeo, mat);
  f1.position.set(0, height / 2, 0.075);
  col.add(f1);

  const f2 = new THREE.Mesh(flangeGeo, mat);
  f2.position.set(0, height / 2, -0.075);
  col.add(f2);

  const web = new THREE.Mesh(webGeo, mat);
  web.position.set(0, height / 2, 0);
  col.add(web);

  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 0.28), mat);
  basePlate.position.y = 0.01;
  col.add(basePlate);

  return col;
}

function buildRoofTrussSpan(spanWidth: number, mat: THREE.Material): THREE.Group {
  const truss = new THREE.Group();
  const half = spanWidth / 2;
  const lowerY = 0;
  const eaveH = 0.42;
  const ridgeH = 1.15;

  // Horizontal bottom chord
  const botChord = new THREE.Mesh(
    new THREE.BoxGeometry(spanWidth, 0.08, 0.08),
    mat,
  );
  botChord.position.y = lowerY;
  truss.add(botChord);

  // Sloped left & right top chords meeting at ridge
  const slopeLen = Math.hypot(half, ridgeH - eaveH);
  const slopeAngle = Math.atan2(ridgeH - eaveH, half);

  for (const s of [-1, 1] as const) {
    const topChord = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.09, 0.09),
      mat,
    );
    topChord.position.set(s * (half * 0.5), (eaveH + ridgeH) * 0.5, 0);
    topChord.rotation.z = s * -slopeAngle;
    truss.add(topChord);
  }

  // Open-web vertical & diagonal truss struts (6 bays per half)
  const webCount = 10;
  for (let i = 0; i <= webCount; i++) {
    const t = i / webCount;
    const x = -half + t * spanWidth;
    const topY =
      eaveH + (ridgeH - eaveH) * (1 - Math.abs(x) / half);
    const strutH = Math.max(0.2, topY - lowerY);
    const vert = new THREE.Mesh(
      new THREE.BoxGeometry(0.036, strutH, 0.036),
      mat,
    );
    vert.position.set(x, lowerY + strutH * 0.5, 0);
    truss.add(vert);

    if (i < webCount) {
      const xNext = -half + ((i + 1) / webCount) * spanWidth;
      const topNext =
        eaveH + (ridgeH - eaveH) * (1 - Math.abs(xNext) / half);
      const p1 = new THREE.Vector3(x, lowerY, 0);
      const p2 = new THREE.Vector3(xNext, topNext, 0);
      const dir = p2.clone().sub(p1);
      const diag = new THREE.Mesh(
        new THREE.BoxGeometry(0.028, dir.length(), 0.028),
        mat,
      );
      diag.position.copy(p1).add(p2).multiplyScalar(0.5);
      diag.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.normalize(),
      );
      truss.add(diag);
    }
  }

  return truss;
}

function buildWoodenPallet(
  w: number,
  d: number,
  mat: THREE.Material,
): THREE.Group {
  const pallet = new THREE.Group();
  const h = 0.12;
  // 3 stringers
  for (const sx of [-w * 0.42, 0, w * 0.42]) {
    const runner = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, h * 0.72, d),
      mat,
    );
    runner.position.set(sx, h * 0.36, 0);
    pallet.add(runner);
  }
  // 5 top deck slats
  for (let i = 0; i < 5; i++) {
    const tz = -d * 0.44 + (i / 4) * (d * 0.88);
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(w, h * 0.28, d * 0.14),
      mat,
    );
    slat.position.set(0, h * 0.86, tz);
    pallet.add(slat);
  }
  return pallet;
}

function buildPalletLoad(
  w: number,
  d: number,
  variant: number,
  mats: WarehouseMaterials,
): THREE.Group {
  const load = new THREE.Group();
  load.add(buildWoodenPallet(w, d, mats.palletWood));
  const baseY = 0.12;

  if (variant % 4 === 0) {
    // Stacked flat corrugated cardboard sheets (signature warehouse look in Images 2, 5, 6!)
    const stackH = 0.56;
    const stack = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.9, stackH, d * 0.86),
      mats.cardboardDark,
    );
    stack.position.y = baseY + stackH * 0.5;
    load.add(stack);
    // Horizontal flute seam stripes
    for (let s = 0; s < 4; s++) {
      const seam = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.91, 0.012, d * 0.87),
        mats.cardboard,
      );
      seam.position.y = baseY + 0.11 + s * 0.12;
      load.add(seam);
    }
  } else if (variant % 4 === 1) {
    // Shrink-wrapped box stack
    const block = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.86, 0.68, d * 0.84),
      mats.shrinkWrap,
    );
    block.position.y = baseY + 0.34;
    load.add(block);
    const innerTop = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.8, 0.06, d * 0.78),
      mats.cardboard,
    );
    innerTop.position.y = baseY + 0.68;
    load.add(innerTop);
  } else if (variant % 4 === 2) {
    // White bubble-wrap & foam rolls (Images 2 & 6!)
    const rollCount = 3;
    const rollR = (w * 0.82) / (rollCount * 2);
    for (let i = 0; i < rollCount; i++) {
      const rx = -w * 0.3 + i * (w * 0.3);
      const roll = new THREE.Mesh(
        new THREE.CylinderGeometry(rollR, rollR, d * 0.84, 18),
        mats.foamRollWhite,
      );
      roll.rotation.x = Math.PI / 2;
      roll.position.set(rx, baseY + rollR, 0);
      load.add(roll);
    }
  } else {
    // 2x2 grid of brown cartons stacked 2 high
    const bw = w * 0.42;
    const bd = d * 0.41;
    const bh = 0.3;
    for (const lx of [-1, 1]) {
      for (const lz of [-1, 1]) {
        for (let ly = 0; ly < 2; ly++) {
          const box = new THREE.Mesh(
            new THREE.BoxGeometry(bw, bh, bd),
            (lx + ly) % 2 === 0 ? mats.cardboard : mats.cardboardDark,
          );
          box.position.set(
            lx * (bw * 0.52),
            baseY + bh * 0.5 + ly * (bh + 0.004),
            lz * (bd * 0.52),
          );
          load.add(box);
        }
      }
    }
  }
  return load;
}

function buildRackAssembly(
  spec: RackSpec,
  mats: WarehouseMaterials,
): THREE.Group {
  const rack = new THREE.Group();
  rack.position.set(spec.x, 0, spec.z);
  rack.rotation.y = spec.rotY;

  const bayLen = spec.length / spec.bays;
  const halfL = spec.length / 2;
  const halfD = spec.depth / 2;
  const postSize = 0.075;

  // Upright posts & diagonal end/bay bracing
  for (let b = 0; b <= spec.bays; b++) {
    const px = -halfL + b * bayLen;
    for (const pz of [-halfD + postSize / 2, halfD - postSize / 2]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(postSize, spec.height, postSize),
        mats.steelFrameWhite,
      );
      post.position.set(px, spec.height / 2, pz);
      rack.add(post);
    }
    // Cross-ties between front and back posts
    for (let h = 0.45; h < spec.height - 0.3; h += 0.85) {
      const tie = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.04, spec.depth - postSize),
        mats.steelFrameWhite,
      );
      tie.position.set(px, h, 0);
      rack.add(tie);
    }
  }

  // Horizontal beams & shelf loads
  const levelStep =
    spec.style === 'pallet'
      ? (spec.height - 0.55) / spec.levels
      : (spec.height - 0.35) / spec.levels;

  for (let l = 0; l < spec.levels; l++) {
    const ly =
      spec.style === 'pallet'
        ? 0.06 + l * levelStep
        : 0.14 + l * levelStep;

    if (l > 0 || spec.style === 'bins') {
      for (const pz of [-halfD + postSize / 2, halfD - postSize / 2]) {
        const beam = new THREE.Mesh(
          new THREE.BoxGeometry(spec.length, 0.075, 0.045),
          mats.steelFrameWhite,
        );
        beam.position.set(0, ly, pz);
        rack.add(beam);
      }

      // Wire/wood shelf deck
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(spec.length - 0.08, 0.025, spec.depth - 0.08),
        spec.style === 'pallet' ? mats.steelGalvanized : mats.palletWood,
      );
      deck.position.set(0, ly + 0.025, 0);
      rack.add(deck);
    }

    const loadY = l === 0 && spec.style === 'pallet' ? 0 : ly + 0.038;
    for (let b = 0; b < spec.bays; b++) {
      const bx = -halfL + (b + 0.5) * bayLen;
      if (spec.style === 'pallet') {
        for (const sub of [-0.24, 0.24]) {
          const load = buildPalletLoad(
            bayLen * 0.44,
            spec.depth * 0.86,
            b * 3 + l + (sub > 0 ? 1 : 0),
            mats,
          );
          load.position.set(bx + sub * bayLen, loadY, 0);
          rack.add(load);
        }
      } else {
        // Blue & Grey Plastic Storage Bins (Images 3 & 6)
        const binCount = 4;
        const binW = (bayLen - 0.14) / binCount;
        for (let k = 0; k < binCount; k++) {
          const binX = bx - (bayLen - 0.14) / 2 + (k + 0.5) * binW;
          const isBlue = (k + l + b) % 3 === 0;
          const binMat =
            (k + l) % 4 === 3
              ? mats.cardboard
              : isBlue
                ? mats.binBlue
                : mats.binGrey;
          const bin = new THREE.Mesh(
            new THREE.BoxGeometry(binW * 0.84, 0.26, spec.depth * 0.82),
            binMat,
          );
          bin.position.set(binX, loadY + 0.13, 0);
          rack.add(bin);
        }
      }
    }
  }

  return rack;
}

function buildTableAssembly(
  spec: TableSpec,
  mats: WarehouseMaterials,
): THREE.Group {
  const table = new THREE.Group();
  table.position.set(spec.x, 0, spec.z);
  table.rotation.y = spec.rotY;

  const w = spec.width;
  const d = spec.depth;
  const h = spec.height;

  // Steel leg posts
  for (const sx of [-w / 2 + 0.06, 0, w / 2 - 0.06]) {
    for (const sz of [-d / 2 + 0.06, d / 2 - 0.06]) {
      const leg = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, h - 0.04, 0.05),
        mats.steelFrameWhite,
      );
      leg.position.set(sx, (h - 0.04) / 2, sz);
      table.add(leg);
    }
  }

  // Lower steel shelf + wood tabletop
  const lowerShelf = new THREE.Mesh(
    new THREE.BoxGeometry(w - 0.06, 0.028, d - 0.06),
    mats.butcherBlockWood,
  );
  lowerShelf.position.y = 0.22;
  table.add(lowerShelf);

  const topMat =
    spec.kind === 'staging' ? mats.palletWood : mats.butcherBlockWood;
  const top = new THREE.Mesh(
    new THREE.BoxGeometry(w, 0.048, d),
    topMat,
  );
  top.position.y = h - 0.024;
  table.add(top);

  if (spec.kind === 'packing') {
    // Red & white tabletop tape/strapping machine (Images 4, 6, 7)
    const machineBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.08, 0.42),
      mats.steelFrameWhite,
    );
    machineBase.position.set(-w * 0.28, h + 0.04, 0);
    table.add(machineBase);

    const machineArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.34, 0.16),
      mats.tapeRed,
    );
    machineArm.position.set(-w * 0.28, h + 0.23, -0.08);
    table.add(machineArm);

    const tapeRoll = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.07, 20),
      mats.cardboard,
    );
    tapeRoll.rotation.z = Math.PI / 2;
    tapeRoll.position.set(-w * 0.28, h + 0.38, -0.06);
    table.add(tapeRoll);

    // Packing boxes & supplies on tabletop & lower shelf
    for (const bx of [0.15, 0.58, 0.96]) {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.28, 0.32),
        mats.cardboard,
      );
      box.position.set(bx, h + 0.14, 0.05);
      table.add(box);
    }
    for (const bx of [-0.75, -0.15, 0.45, 0.95]) {
      const underBox = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.36, 0.55),
        mats.cardboardDark,
      );
      underBox.position.set(bx, 0.24 + 0.18, 0);
      table.add(underBox);
    }
  } else if (spec.kind === 'staging') {
    // Low staging bench loaded with flat cardboard sheets & shipping cartons (Images 5, 6, 7)
    const flatStack = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.26, 0.78),
      mats.cardboardDark,
    );
    flatStack.position.set(-0.68, h + 0.13, 0);
    table.add(flatStack);

    for (const [bx, bz, bh] of [
      [0.25, -0.15, 0.38],
      [0.25, 0.28, 0.32],
      [0.75, 0.08, 0.46],
      [0.75, 0.08, 0.26],
    ]) {
      const carton = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, bh, 0.38),
        mats.cardboard,
      );
      carton.position.set(bx, h + bh * 0.5, bz);
      table.add(carton);
    }
    const filmRoll = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.085, 0.36, 16),
      mats.foamRollWhite,
    );
    filmRoll.rotation.z = Math.PI / 2;
    filmRoll.position.set(-0.15, h + 0.085, 0.32);
    table.add(filmRoll);
  } else {
    // Left wall supply bench + wall-mounted bubble-wrap & tape racks (Image 2 left)
    for (const sz of [-0.65, 0.15, 0.7]) {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.34, 0.48),
        mats.cardboardDark,
      );
      box.position.set(0, 0.24 + 0.17, sz);
      table.add(box);
    }
    // Wall dispenser rolls above supply table
    for (const ry of [1.25, 1.58]) {
      for (const rz of [-0.55, 0.25]) {
        const roll = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.11, 0.52, 18),
          ry > 1.4 ? mats.foamRollWhite : mats.cardboard,
        );
        roll.rotation.x = Math.PI / 2;
        roll.position.set(-w * 0.26, ry, rz);
        table.add(roll);
      }
    }
  }

  return table;
}

export function buildWarehouse(
  maxAnisotropy: number,
  isSoftwareGl: boolean,
): BuiltWarehouse {
  const mats = createWarehouseMaterials(maxAnisotropy, isSoftwareGl);
  const group = new THREE.Group();
  group.name = 'WarehouseFacility';

  const {
    width,
    depth,
    halfW,
    halfD,
    eaveY,
    ridgeY,
    cmuHeight,
    wallThickness,
    bayDoor,
    manDoor,
    storageRoom,
    securityCam: secSpec,
  } = WAREHOUSE_DIMS;

  // 1. Concrete Slab Floor + Exterior Concrete Apron
  const floorGeo = new THREE.PlaneGeometry(width, depth);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, mats.concreteFloor);
  floorMesh.receiveShadow = !isSoftwareGl;
  group.add(floorMesh);

  const apronGeo = new THREE.PlaneGeometry(width + 12, 10);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMesh = new THREE.Mesh(apronGeo, mats.exteriorApron);
  apronMesh.position.set(0, -0.008, halfD + 5);
  group.add(apronMesh);

  // Exterior opposing building facade visible through open roll-up bay door (Images 5, 6, 7)
  const extBuilding = new THREE.Mesh(
    new THREE.BoxGeometry(width + 8, 6.8, 0.4),
    mats.ribbedMetalWall,
  );
  extBuilding.position.set(0, 3.4, halfD + 9.8);
  group.add(extBuilding);

  // Painted/Taped White Floor Aisle Lane Markings & Dashed Tracing Guides
  const addFloorLine = (x1: number, z1: number, x2: number, z2: number, w = 0.065) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const geo = new THREE.PlaneGeometry(w, len);
    geo.rotateX(-Math.PI / 2);
    const line = new THREE.Mesh(geo, mats.floorLinePaint);
    line.position.set((x1 + x2) / 2, 0.003, (z1 + z2) / 2);
    line.rotation.y = Math.atan2(x2 - x1, z2 - z1);
    group.add(line);
  };

  // Perimeter aisle lane stripes matching Photos 3, 4, 5, 6, 7
  addFloorLine(-5.8, -4.6, -5.8, 6.8);
  addFloorLine(-0.1, -4.6, -0.1, 6.8);
  addFloorLine(3.3, -4.6, 3.3, 6.8);
  addFloorLine(-5.8, -4.6, 7.6, -4.6);
  addFloorLine(-5.8, 2.2, 7.6, 2.2);

  // Static dashed robot navigation centerlane guide along main warehouse corridor (3D floor-painted dashes)
  const guideDashTransforms: { x: number; z: number; rotY: number; len: number }[] = [];
  const pushDashedSegment = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    dash = 0.34,
    gap = 0.26,
  ) => {
    const total = Math.hypot(bx - ax, bz - az);
    const step = dash + gap;
    const dx = (bx - ax) / total;
    const dz = (bz - az) / total;
    const rotY = Math.atan2(dx, dz);
    for (let d = 0; d < total; d += step) {
      const end = Math.min(total, d + dash);
      const segLen = end - d;
      if (segLen > 0.04) {
        guideDashTransforms.push({
          x: ax + dx * (d + segLen * 0.5),
          z: az + dz * (d + segLen * 0.5),
          rotY,
          len: segLen,
        });
      }
    }
  };
  pushDashedSegment(-4.2, 6.6, -4.2, -4.1);
  pushDashedSegment(-4.2, -4.1, 3.3, -4.1);
  pushDashedSegment(3.3, -4.1, 3.3, 4.4);
  pushDashedSegment(-4.2, 3.6, 3.3, 3.6);

  const unitDashGeo = new THREE.PlaneGeometry(0.046, 1);
  unitDashGeo.rotateX(-Math.PI / 2);
  const guideLines = new THREE.InstancedMesh(
    unitDashGeo,
    mats.floorLinePaint,
    guideDashTransforms.length,
  );
  const dummyObj = new THREE.Object3D();
  for (let i = 0; i < guideDashTransforms.length; i++) {
    const g = guideDashTransforms[i];
    dummyObj.position.set(g.x, 0.005, g.z);
    dummyObj.rotation.set(0, g.rotY, 0);
    dummyObj.scale.set(1, 1, g.len);
    dummyObj.updateMatrix();
    guideLines.setMatrixAt(i, dummyObj.matrix);
  }
  guideLines.instanceMatrix.needsUpdate = true;
  group.add(guideLines);

  // 2. Perimeter CMU Lower Walls + Upper Ribbed Metal Panels + Structural Steel Columns
  const buildLongWallSegment = (
    cx: number,
    cz: number,
    len: number,
    rotY: number,
  ) => {
    const seg = new THREE.Group();
    seg.position.set(cx, 0, cz);
    seg.rotation.y = rotY;

    const lower = buildWallPanel(len, cmuHeight, wallThickness, mats.cmuWall);
    lower.position.y = cmuHeight / 2;
    seg.add(lower);

    const girt = new THREE.Mesh(
      new THREE.BoxGeometry(len, 0.22, wallThickness + 0.08),
      mats.steelFrameWhite,
    );
    girt.position.y = cmuHeight + 0.11;
    seg.add(girt);

    const upperH = eaveY - (cmuHeight + 0.22);
    const upper = buildWallPanel(len, upperH, wallThickness * 0.85, mats.ribbedMetalWall);
    upper.position.y = cmuHeight + 0.22 + upperH / 2;
    seg.add(upper);

    return seg;
  };

  // Back wall (-Z), Left wall (-X), Right wall (+X)
  group.add(buildLongWallSegment(0, -halfD, width, 0));
  group.add(buildLongWallSegment(-halfW, 0, depth, Math.PI / 2));
  group.add(buildLongWallSegment(halfW, 0, depth, Math.PI / 2));

  // Front Wall (+Z) split around the wide Open Overhead Rolling Bay Door (x = -4.2, width = 3.6 -> -6.0..-2.4)
  const doorLeftEdge = bayDoor.centerX - bayDoor.width / 2; // -6.0
  const doorRightEdge = bayDoor.centerX + bayDoor.width / 2; // -2.4
  const leftFrontW = doorLeftEdge - -halfW; // 3.0
  const rightFrontW = halfW - doorRightEdge; // 11.4

  group.add(
    buildLongWallSegment(-halfW + leftFrontW / 2, halfD, leftFrontW, 0),
  );
  group.add(
    buildLongWallSegment(doorRightEdge + rightFrontW / 2, halfD, rightFrontW, 0),
  );

  // Header wall & ribbed cladding above open bay door
  const headerH = eaveY - bayDoor.height;
  const doorHeader = buildWallPanel(
    bayDoor.width + 0.2,
    headerH,
    wallThickness,
    mats.ribbedMetalWall,
  );
  doorHeader.position.set(
    bayDoor.centerX,
    bayDoor.height + headerH / 2,
    halfD,
  );
  group.add(doorHeader);

  // Overhead Roll-Up Steel Door Drum, Slats, Tracks, Pull Chain & Yellow Bollards (Image 5 & 7)
  const rollDoorDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.2, bayDoor.width + 0.24, 18),
    mats.doorGreySteel,
  );
  rollDoorDrum.rotation.z = Math.PI / 2;
  rollDoorDrum.position.set(bayDoor.centerX, bayDoor.height + 0.16, halfD - 0.18);
  group.add(rollDoorDrum);

  const rolledCurtainLip = new THREE.Mesh(
    new THREE.BoxGeometry(bayDoor.width - 0.06, 0.42, 0.06),
    mats.steelGalvanized,
  );
  rolledCurtainLip.position.set(bayDoor.centerX, bayDoor.height - 0.16, halfD - 0.04);
  group.add(rolledCurtainLip);

  for (const s of [-1, 1] as const) {
    const jambX = bayDoor.centerX + s * (bayDoor.width / 2);
    const track = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, bayDoor.height + 0.3, 0.16),
      mats.steelGalvanized,
    );
    track.position.set(jambX, (bayDoor.height + 0.3) / 2, halfD - 0.06);
    group.add(track);

    const bollard = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.065, 0.92, 14),
      mats.safetyYellow,
    );
    bollard.position.set(jambX + s * 0.18, 0.46, halfD - 0.24);
    group.add(bollard);
  }

  // Bay door wall control box & personnel grey steel door (x = -1.45)
  const doorSwitch = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.22, 0.08),
    mats.doorGreySteel,
  );
  doorSwitch.position.set(doorLeftEdge - 0.38, 1.35, halfD - 0.15);
  group.add(doorSwitch);

  const manDoorFrame = new THREE.Mesh(
    new THREE.BoxGeometry(manDoor.width + 0.12, manDoor.height + 0.08, wallThickness + 0.06),
    mats.steelFrameWhite,
  );
  manDoorFrame.position.set(manDoor.centerX, manDoor.height / 2, halfD);
  group.add(manDoorFrame);

  const manDoorLeaf = new THREE.Mesh(
    new THREE.BoxGeometry(manDoor.width - 0.04, manDoor.height - 0.04, wallThickness + 0.08),
    mats.doorGreySteel,
  );
  manDoorLeaf.position.set(manDoor.centerX, manDoor.height / 2, halfD);
  group.add(manDoorLeaf);

  // 3. Enclosed Corner Storage / Office Room (back-left, Images 1, 6, 8)
  const srW = storageRoom.maxX - storageRoom.minX;
  const srD = storageRoom.maxZ - storageRoom.minZ;
  const srWall = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, storageRoom.height, srD),
    mats.cmuWall,
  );
  srWall.position.set(
    storageRoom.maxX - 0.08,
    storageRoom.height / 2,
    (storageRoom.minZ + storageRoom.maxZ) / 2,
  );
  group.add(srWall);

  const srFront = new THREE.Mesh(
    new THREE.BoxGeometry(srW, storageRoom.height, 0.16),
    mats.cmuWall,
  );
  srFront.position.set(
    (storageRoom.minX + storageRoom.maxX) / 2,
    storageRoom.height / 2,
    storageRoom.maxZ - 0.08,
  );
  group.add(srFront);

  const srRoof = new THREE.Mesh(
    new THREE.BoxGeometry(srW, 0.14, srD),
    mats.steelFrameWhite,
  );
  srRoof.position.set(
    (storageRoom.minX + storageRoom.maxX) / 2,
    storageRoom.height,
    (storageRoom.minZ + storageRoom.maxZ) / 2,
  );
  group.add(srRoof);

  const srDoor = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 2.2, 1.0),
    mats.doorGreySteel,
  );
  srDoor.position.set(storageRoom.maxX - 0.06, 1.1, -5.45);
  group.add(srDoor);

  // 4. Structural White Steel H-Columns, Gable Trusses, Purlins & Downward-Facing Ceiling Deck
  for (const colPos of INTERIOR_COLUMNS) {
    const col = buildHColumn(eaveY, mats.steelFrameWhite);
    col.position.set(colPos.x, 0, colPos.z);
    group.add(col);
  }
  // Perimeter wall columns
  for (const cz of [-6.75, -3.5, 0, 3.2, 6.75]) {
    for (const sx of [-halfW + 0.18, halfW - 0.18]) {
      const col = buildHColumn(eaveY, mats.steelFrameWhite);
      col.position.set(sx, 0, cz);
      col.rotation.y = Math.PI / 2;
      group.add(col);
    }
  }

  // Overhead horizontal longitudinal crane/girt beams (Images 3, 4, 5, 6)
  for (const gx of [-4.2, 3.3]) {
    const girder = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.34, depth - 0.3),
      mats.steelFrameWhite,
    );
    girder.position.set(gx, eaveY - 0.45, 0);
    group.add(girder);
  }

  // Open-web Roof Trusses spanning X across the 18m width
  const trussZs = [-5.8, -3.5, -1.1, 1.2, 3.5, 5.8];
  for (const tz of trussZs) {
    const truss = buildRoofTrussSpan(width - 0.3, mats.steelFrameWhite);
    truss.position.set(0, eaveY - 0.15, tz);
    group.add(truss);
  }

  // Longitudinal roof purlins
  for (const px of [-6.8, -4.5, -2.2, 0, 2.2, 4.5, 6.8]) {
    const purlinY =
      eaveY + 0.28 + (ridgeY - eaveY) * (1 - Math.abs(px) / halfW);
    const purlin = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.1, depth - 0.2),
      mats.steelFrameWhite,
    );
    purlin.position.set(px, purlinY, 0);
    group.add(purlin);
  }

  // Sloped ribbed white steel ceiling decking (FrontSide facing downward -Y so outside cutaway view works like Image 6!)
  const slopeHalfW = Math.hypot(halfW, ridgeY - eaveY);
  const roofSlopeAngle = Math.atan2(ridgeY - eaveY, halfW);
  const roofDeckMat = mats.ribbedMetalWall.clone();
  roofDeckMat.side = THREE.FrontSide;
  for (const s of [-1, 1] as const) {
    const deckGeo = new THREE.PlaneGeometry(slopeHalfW, depth);
    deckGeo.rotateX(Math.PI / 2); // normal faces -Y (downward inside warehouse)
    const deck = new THREE.Mesh(deckGeo, roofDeckMat);
    deck.position.set(s * (halfW / 2), (eaveY + ridgeY) / 2 + 0.32, 0);
    deck.rotation.z = s * -roofSlopeAngle;
    group.add(deck);
  }

  // 5. Interior Racks, Packing Tables & Floor Pallets (Images 2, 3, 4, 5, 6, 7)
  for (const rackSpec of RACK_SPECS) {
    group.add(buildRackAssembly(rackSpec, mats));
  }
  for (const tableSpec of TABLE_SPECS) {
    group.add(buildTableAssembly(tableSpec, mats));
  }
  for (let i = 0; i < PALLET_STACKS.length; i++) {
    const ps = PALLET_STACKS[i];
    const pGroup = buildPalletLoad(1.16, 1.12, ps.wrapped ? 1 : 3 + i, mats);
    pGroup.position.set(ps.x, 0, ps.z);
    pGroup.rotation.y = ps.rotY;
    group.add(pGroup);
  }

  // 6. Suspended High-Bay LED Dome Lights (controlled via Remote Room Light button)
  const lightPoints: THREE.PointLight[] = [];
  for (let i = 0; i < HIGH_BAY_LIGHTS.length; i++) {
    const hl = HIGH_BAY_LIGHTS[i];
    const fixture = new THREE.Group();
    fixture.position.set(hl.x, hl.y, hl.z);

    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.95, 8),
      mats.steelGalvanized,
    );
    stem.position.y = 0.48;
    fixture.add(stem);

    const driver = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.1, 0.14, 14),
      mats.highBayDome,
    );
    driver.position.y = 0.1;
    fixture.add(driver);

    const hood = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.26, 0.16, 18, 1, false),
      mats.highBayDome,
    );
    fixture.add(hood);

    const bulb = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.22, 0.03, 18),
      mats.highBayEmitter,
    );
    bulb.position.y = -0.08;
    fixture.add(bulb);

    group.add(fixture);

    // Budgeted 4 key PointLights across bays so software & GPU render fast while lighting the whole hall
    if (i === 1 || i === 3 || i === 5 || i === 7) {
      const pt = new THREE.PointLight(0xf6f8ff, 14, 22, 1.5);
      pt.position.set(hl.x, hl.y - 0.25, hl.z);
      group.add(pt);
      lightPoints.push(pt);
    }
  }

  // 7. Controllable Corner PTZ Security Camera Assembly (sees entire warehouse!)
  const secMount = new THREE.Group();
  secMount.position.set(secSpec.x, secSpec.y, secSpec.z);

  const wallArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.06, 0.06),
    mats.steelGalvanized,
  );
  wallArm.position.set(0.12, 0.18, 0.12);
  wallArm.rotation.y = Math.PI / 4;
  secMount.add(wallArm);

  const domeHousing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.15, 0.12, 20),
    mats.steelFrameWhite,
  );
  domeHousing.position.y = 0.12;
  secMount.add(domeHousing);

  const panGroup = new THREE.Group();
  panGroup.rotation.y = secSpec.baseYaw;
  secMount.add(panGroup);

  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.x = secSpec.basePitch;
  panGroup.add(tiltGroup);

  const camCore = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.09, 0.15),
    mats.securityBody,
  );
  tiltGroup.add(camCore);

  const camLensBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.04, 0.06, 16),
    mats.steelGalvanized,
  );
  camLensBarrel.rotation.x = Math.PI / 2;
  camLensBarrel.position.z = -0.09;
  tiltGroup.add(camLensBarrel);

  const domeShield = new THREE.Mesh(
    new THREE.SphereGeometry(0.145, 20, 14, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55),
    mats.securityDomeGlass,
  );
  domeShield.position.y = 0.04;
  secMount.add(domeShield);

  // Embedded Security Perspective Camera (looks along -Z in tiltGroup frame)
  const securityCam = new THREE.PerspectiveCamera(64, 192 / 106, 0.15, 36);
  securityCam.position.set(0, 0, -0.14);
  tiltGroup.add(securityCam);

  group.add(secMount);

  // 8. Live Floor Dashed Tracing Space along driven path (crisp 3D painted dash decals)
  const maxTrailDashes = 320;
  const trailDashGeo = new THREE.PlaneGeometry(0.068, 1);
  trailDashGeo.rotateX(-Math.PI / 2);
  const trailMat = new THREE.MeshStandardMaterial({
    color: 0xea6a18,
    roughness: 0.55,
    metalness: 0.05,
    emissive: 0x5c2405,
    emissiveIntensity: 0.35,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const trailDashes = new THREE.InstancedMesh(
    trailDashGeo,
    trailMat,
    maxTrailDashes,
  );
  trailDashes.count = 0;
  trailDashes.frustumCulled = false;
  group.add(trailDashes);

  const trailDummy = new THREE.Object3D();
  const updateDashedTrail = (trail: TrailPoint[]) => {
    if (trail.length < 2) {
      trailDashes.count = 0;
      return;
    }
    let dashIdx = 0;
    for (let i = 0; i < trail.length - 1 && dashIdx < maxTrailDashes; i++) {
      const a = trail[i];
      const b = trail[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.04) continue;
      trailDummy.position.set((a.x + b.x) * 0.5, 0.008, (a.z + b.z) * 0.5);
      trailDummy.rotation.set(0, Math.atan2(dx, dz), 0);
      trailDummy.scale.set(1, 1, len * 0.58);
      trailDummy.updateMatrix();
      trailDashes.setMatrixAt(dashIdx, trailDummy.matrix);
      dashIdx++;
    }
    trailDashes.count = dashIdx;
    trailDashes.instanceMatrix.needsUpdate = true;
  };

  const setRoomLightsOn = (on: boolean) => {
    mats.highBayEmitter.emissiveIntensity = on ? 2.0 : 0.02;
    mats.highBayEmitter.color.setHex(on ? 0xffffff : 0x383d45);
    for (const pt of lightPoints) {
      pt.intensity = on ? 14 : 0;
    }
  };

  const setSecurityPanTilt = (pan: number, tilt: number) => {
    panGroup.rotation.y = secSpec.baseYaw + pan;
    tiltGroup.rotation.x = secSpec.basePitch + tilt;
  };

  // 9. Four Colored Recessed Floor Holes (White, Green, Red, Yellow)
  const holeExtraMats: THREE.Material[] = [];
  const holeExtraTexs: THREE.Texture[] = [];

  const pitCanvas = document.createElement('canvas');
  pitCanvas.width = 256;
  pitCanvas.height = 256;
  const pitCtx = pitCanvas.getContext('2d')!;
  const pitGrad = pitCtx.createRadialGradient(128, 128, 12, 128, 128, 128);
  pitGrad.addColorStop(0, '#040508');
  pitGrad.addColorStop(0.7, '#0a0d12');
  pitGrad.addColorStop(1, '#262b34');
  pitCtx.fillStyle = pitGrad;
  pitCtx.fillRect(0, 0, 256, 256);
  const pitTex = new THREE.CanvasTexture(pitCanvas);
  pitTex.colorSpace = THREE.SRGBColorSpace;
  holeExtraTexs.push(pitTex);

  const pitDiscMat = new THREE.MeshStandardMaterial({
    map: pitTex,
    roughness: 0.92,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const pitWallMat = new THREE.MeshStandardMaterial({
    color: 0x171a21,
    roughness: 0.78,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  holeExtraMats.push(pitDiscMat, pitWallMat);

  const collarProfile: THREE.Vector2[] = [
    new THREE.Vector2(HOLE_OUTER_RADIUS, 0.002),
    new THREE.Vector2(HOLE_OUTER_RADIUS - 0.015, 0.014),
    new THREE.Vector2(HOLE_PIT_RADIUS + 0.062, 0.023),
    new THREE.Vector2(HOLE_PIT_RADIUS, 0.021),
    new THREE.Vector2(HOLE_PIT_RADIUS, 0.002),
  ];
  const collarGeo = new THREE.LatheGeometry(collarProfile, 36);
  collarGeo.computeVertexNormals();
  const pitDiscGeo = new THREE.CircleGeometry(HOLE_PIT_RADIUS + 0.002, 32);
  pitDiscGeo.rotateX(-Math.PI / 2);
  const pitWallGeo = new THREE.CylinderGeometry(
    HOLE_PIT_RADIUS,
    HOLE_PIT_RADIUS * 0.9,
    0.019,
    32,
    1,
    true,
  );

  for (const hole of FLOOR_HOLES) {
    const holeGroup = new THREE.Group();
    holeGroup.position.set(hole.x, 0, hole.z);

    const collarMat = new THREE.MeshStandardMaterial({
      color: hole.hex,
      emissive: hole.hex,
      emissiveIntensity: 0.14,
      roughness: 0.36,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    holeExtraMats.push(collarMat);

    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.receiveShadow = !isSoftwareGl;
    holeGroup.add(collar);

    const pitWall = new THREE.Mesh(pitWallGeo, pitWallMat);
    pitWall.position.y = 0.01;
    holeGroup.add(pitWall);

    const pitBottom = new THREE.Mesh(pitDiscGeo, pitDiscMat);
    pitBottom.position.y = 0.004;
    holeGroup.add(pitBottom);

    group.add(holeGroup);
  }

  // 10. Ten Small Colored Floor Balls (White, Green, Red, Yellow, Black) + Ground Contact Shadows
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 128;
  shadowCanvas.height = 128;
  const sCtx = shadowCanvas.getContext('2d')!;
  const sGrad = sCtx.createRadialGradient(64, 64, 8, 64, 64, 62);
  sGrad.addColorStop(0, 'rgba(0,0,0,0.46)');
  sGrad.addColorStop(0.55, 'rgba(0,0,0,0.22)');
  sGrad.addColorStop(1, 'rgba(0,0,0,0)');
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 128, 128);
  const ballShadowTex = new THREE.CanvasTexture(shadowCanvas);
  ballShadowTex.colorSpace = THREE.SRGBColorSpace;
  holeExtraTexs.push(ballShadowTex);

  const ballSphereGeo = new THREE.SphereGeometry(BALL_RADIUS, 24, 18);
  const ballSeamGeo = new THREE.TorusGeometry(BALL_RADIUS * 0.992, 0.0024, 6, 24);
  const ballShadowGeo = new THREE.CircleGeometry(BALL_RADIUS * 1.35, 18);
  ballShadowGeo.rotateX(-Math.PI / 2);

  interface BallVisual {
    meshGroup: THREE.Group;
    shellMat: THREE.MeshPhysicalMaterial;
    seamMat: THREE.MeshStandardMaterial;
    shadowMesh: THREE.Mesh;
    shadowMat: THREE.MeshBasicMaterial;
  }

  const ballVisuals: BallVisual[] = [];
  for (let i = 0; i < TOTAL_BALL_COUNT; i++) {
    const meshGroup = new THREE.Group();
    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.04,
      clearcoat: 0.65,
      clearcoatRoughness: 0.15,
    });
    const seamMat = new THREE.MeshStandardMaterial({
      color: 0x333944,
      roughness: 0.55,
      metalness: 0.2,
    });
    const sphere = new THREE.Mesh(ballSphereGeo, shellMat);
    sphere.castShadow = !isSoftwareGl;
    sphere.receiveShadow = !isSoftwareGl;
    meshGroup.add(sphere);

    const seam = new THREE.Mesh(ballSeamGeo, seamMat);
    seam.rotation.x = Math.PI * 0.35;
    meshGroup.add(seam);

    const shadowMat = new THREE.MeshBasicMaterial({
      map: ballShadowTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shadowMesh = new THREE.Mesh(ballShadowGeo, shadowMat);
    shadowMesh.position.y = 0.004;

    group.add(meshGroup);
    group.add(shadowMesh);
    holeExtraMats.push(shellMat, seamMat, shadowMat);
    ballVisuals.push({ meshGroup, shellMat, seamMat, shadowMesh, shadowMat });
  }

  const syncBalls = (balls: BallState[]) => {
    for (let i = 0; i < ballVisuals.length; i++) {
      const vis = ballVisuals[i];
      const b = balls[i];
      if (!b) {
        vis.meshGroup.visible = false;
        vis.shadowMesh.visible = false;
        continue;
      }
      vis.meshGroup.visible = true;
      vis.meshGroup.position.set(b.x, b.y, b.z);
      vis.shellMat.color.setHex(b.hex);
      vis.seamMat.color.setHex(b.colorName === 'black' ? 0x525a66 : 0x1e242d);

      const heightAboveFloor = Math.max(0, b.y - BALL_RADIUS);
      const fade = Math.max(0.15, 1 - heightAboveFloor * 1.4);
      vis.shadowMesh.visible = !b.inHoleId && !b.inCollectionBox;
      vis.shadowMesh.position.set(b.x, 0.004, b.z);
      const sScale = 1 + heightAboveFloor * 0.65;
      vis.shadowMesh.scale.set(sScale, 1, sScale);
      vis.shadowMat.opacity = 0.85 * fade;
    }
  };

  // 11. Open-Top Ball Collection Box (holds pickable colored balls)
  const binGroup = new THREE.Group();
  binGroup.position.set(BALL_COLLECTION_BIN.x, 0, BALL_COLLECTION_BIN.z);
  const bw = BALL_COLLECTION_BIN.width;
  const bd = BALL_COLLECTION_BIN.depth;
  const bh = BALL_COLLECTION_BIN.wallHeight;
  const bt = BALL_COLLECTION_BIN.wallThickness;
  const bf = BALL_COLLECTION_BIN.floorThickness;

  const binTray = new THREE.Mesh(
    new THREE.BoxGeometry(bw, bf, bd),
    mats.doorGreySteel,
  );
  binTray.position.y = bf * 0.5;
  binTray.receiveShadow = !isSoftwareGl;
  binGroup.add(binTray);

  // 4 Open-Top Bin Walls (blue industrial crate finish)
  const binSideWalls: { x: number; z: number; sx: number; sz: number }[] = [
    { x: 0, z: bd * 0.5 - bt * 0.5, sx: bw, sz: bt },
    { x: 0, z: -bd * 0.5 + bt * 0.5, sx: bw, sz: bt },
    { x: bw * 0.5 - bt * 0.5, z: 0, sx: bt, sz: bd - bt * 2 },
    { x: -bw * 0.5 + bt * 0.5, z: 0, sx: bt, sz: bd - bt * 2 },
  ];
  for (const w of binSideWalls) {
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(w.sx, bh, w.sz),
      mats.binBlue,
    );
    wall.position.set(w.x, bh * 0.5, w.z);
    wall.castShadow = !isSoftwareGl;
    wall.receiveShadow = !isSoftwareGl;
    binGroup.add(wall);
  }
  // Yellow corner guards on Collection Box
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, bh + 0.012, 0.055),
        mats.safetyYellow,
      );
      cap.position.set(
        sx * (bw * 0.5 - 0.022),
        (bh + 0.012) * 0.5,
        sz * (bd * 0.5 - 0.022),
      );
      binGroup.add(cap);
    }
  }
  group.add(binGroup);

  // 12. Marked Floor Box Transfer Zones + 6 Interactive Movable Shipping Boxes
  const zonePaintMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.72,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  holeExtraMats.push(zonePaintMat);

  for (const zone of BOX_DROP_ZONES) {
    const borderT = 0.045;
    const bars: { x: number; z: number; w: number; d: number }[] = [
      { x: 0, z: zone.depth * 0.5, w: zone.width, d: borderT },
      { x: 0, z: -zone.depth * 0.5, w: zone.width, d: borderT },
      { x: zone.width * 0.5, z: 0, w: borderT, d: zone.depth },
      { x: -zone.width * 0.5, z: 0, w: borderT, d: zone.depth },
    ];
    for (const b of bars) {
      const barGeo = new THREE.PlaneGeometry(b.w, b.d);
      barGeo.rotateX(-Math.PI / 2);
      const bar = new THREE.Mesh(barGeo, zonePaintMat);
      bar.position.set(zone.x + b.x, 0.005, zone.z + b.z);
      group.add(bar);
    }
  }

  const tapeStripMat = new THREE.MeshStandardMaterial({
    color: 0xe3d6bd,
    roughness: 0.34,
    metalness: 0.04,
  });
  const labelMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f8,
    roughness: 0.55,
    metalness: 0.02,
  });
  holeExtraMats.push(tapeStripMat, labelMat);

  interface BoxVisual {
    meshGroup: THREE.Group;
    shadowMesh: THREE.Mesh;
    shadowMat: THREE.MeshBasicMaterial;
  }
  const boxVisuals: BoxVisual[] = [];
  const boxUnitGeo = new THREE.BoxGeometry(1, 1, 1);
  const boxShadowGeo = new THREE.PlaneGeometry(1, 1);
  boxShadowGeo.rotateX(-Math.PI / 2);

  for (let i = 0; i < 6; i++) {
    const meshGroup = new THREE.Group();
    const carton = new THREE.Mesh(
      boxUnitGeo,
      i % 2 === 0 ? mats.cardboard : mats.cardboardDark,
    );
    carton.castShadow = !isSoftwareGl;
    carton.receiveShadow = !isSoftwareGl;
    meshGroup.add(carton);

    const topTape = new THREE.Mesh(boxUnitGeo, tapeStripMat);
    topTape.scale.set(0.18, 0.018, 1.006);
    topTape.position.y = 0.501;
    meshGroup.add(topTape);

    const frontLabel = new THREE.Mesh(boxUnitGeo, labelMat);
    frontLabel.scale.set(0.32, 0.24, 0.014);
    frontLabel.position.set(0.16, 0.08, 0.502);
    meshGroup.add(frontLabel);

    const shadowMat = new THREE.MeshBasicMaterial({
      map: ballShadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shadowMesh = new THREE.Mesh(boxShadowGeo, shadowMat);
    shadowMesh.position.y = 0.004;

    group.add(meshGroup);
    group.add(shadowMesh);
    holeExtraMats.push(shadowMat);
    boxVisuals.push({ meshGroup, shadowMesh, shadowMat });
  }

  const syncBoxes = (boxes: MovableBoxState[]) => {
    for (let i = 0; i < boxVisuals.length; i++) {
      const vis = boxVisuals[i];
      const b = boxes[i];
      if (!b) {
        vis.meshGroup.visible = false;
        vis.shadowMesh.visible = false;
        continue;
      }
      vis.meshGroup.visible = true;
      vis.meshGroup.position.set(b.x, b.y, b.z);
      vis.meshGroup.rotation.set(0, b.yaw, 0);
      vis.meshGroup.scale.set(b.w, b.h, b.d);

      const heightAboveFloor = Math.max(0, b.y - b.h * 0.5);
      vis.shadowMesh.visible = heightAboveFloor < 0.85;
      vis.shadowMesh.position.set(b.x, 0.004, b.z);
      vis.shadowMesh.rotation.set(0, b.yaw, 0);
      vis.shadowMesh.scale.set(b.w * 1.28, 1, b.d * 1.28);
      vis.shadowMat.opacity = 0.6 * Math.max(0.15, 1 - heightAboveFloor * 0.8);
    }
  };

  // 13. Electric Battery Charging Station at End of Door Section
  const stationGroup = new THREE.Group();
  stationGroup.name = 'ChargingStationDoorEnd';

  const padMat = new THREE.MeshStandardMaterial({
    color: 0x1b1f27,
    roughness: 0.72,
    metalness: 0.14,
  });
  const copperPadMat = new THREE.MeshStandardMaterial({
    color: 0xd99b38,
    roughness: 0.28,
    metalness: 0.85,
  });
  const chargerCabinetMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.42,
    metalness: 0.52,
  });
  const chargerLedMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.4,
    roughness: 0.18,
    metalness: 0.1,
  });
  holeExtraMats.push(padMat, copperPadMat, chargerCabinetMat, chargerLedMat);

  // Floor Inductive Charging Bay Pad
  const dockBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 0.012, 1.12),
    padMat,
  );
  dockBase.position.set(CHARGING_STATION.dockX, 0.006, CHARGING_STATION.dockZ);
  dockBase.receiveShadow = !isSoftwareGl;
  stationGroup.add(dockBase);

  // Yellow Perimeter Safety Frame around Charging Pad
  for (const sx of [-0.46, 0.46]) {
    const sideBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.014, 1.12),
      mats.safetyYellow,
    );
    sideBar.position.set(CHARGING_STATION.dockX + sx, 0.007, CHARGING_STATION.dockZ);
    stationGroup.add(sideBar);
  }
  const frontEntryBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 0.014, 0.05),
    mats.safetyYellow,
  );
  frontEntryBar.position.set(
    CHARGING_STATION.dockX,
    0.007,
    CHARGING_STATION.dockZ - 0.54,
  );
  stationGroup.add(frontEntryBar);

  // Twin Inductive Contact Strips + Wheel Stop Bumper
  for (const sx of [-0.18, 0.18]) {
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.016, 0.62),
      copperPadMat,
    );
    plate.position.set(CHARGING_STATION.dockX + sx, 0.009, CHARGING_STATION.dockZ + 0.06);
    stationGroup.add(plate);
  }
  const wheelStop = new THREE.Mesh(
    new THREE.BoxGeometry(0.84, 0.06, 0.09),
    mats.safetyYellow,
  );
  wheelStop.position.set(CHARGING_STATION.dockX, 0.03, CHARGING_STATION.dockZ + 0.48);
  wheelStop.castShadow = !isSoftwareGl;
  stationGroup.add(wheelStop);

  // Upright Charging Pedestal Tower right at End of Door Wall
  const pedX = CHARGING_STATION.pedestalX;
  const pedZ = CHARGING_STATION.pedestalZ;

  const pedPlinth = new THREE.Mesh(
    new THREE.BoxGeometry(0.88, 0.08, 0.36),
    mats.steelGalvanized,
  );
  pedPlinth.position.set(pedX, 0.04, pedZ);
  pedPlinth.castShadow = !isSoftwareGl;
  stationGroup.add(pedPlinth);

  const pedTower = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 1.02, 0.28),
    chargerCabinetMat,
  );
  pedTower.position.set(pedX, 0.59, pedZ);
  pedTower.castShadow = !isSoftwareGl;
  pedTower.receiveShadow = !isSoftwareGl;
  stationGroup.add(pedTower);

  const pedAccentHood = new THREE.Mesh(
    new THREE.BoxGeometry(0.72, 0.09, 0.32),
    mats.safetyYellow,
  );
  pedAccentHood.position.set(pedX, 1.13, pedZ);
  stationGroup.add(pedAccentHood);

  // Glowing LED Charge Level Bar + Top Beacon on Charger Tower (facing warehouse -Z)
  const ledStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.075, 0.025),
    chargerLedMat,
  );
  ledStrip.position.set(pedX, 0.88, pedZ - 0.145);
  stationGroup.add(ledStrip);

  const ledVertical = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.46, 0.024),
    chargerLedMat,
  );
  ledVertical.position.set(pedX - 0.23, 0.62, pedZ - 0.145);
  stationGroup.add(ledVertical);

  const chargerBeacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.045, 0.065, 16),
    chargerLedMat,
  );
  chargerBeacon.position.set(pedX, 1.21, pedZ);
  stationGroup.add(chargerBeacon);

  // Inductive Nose Coupler Pad & Power Conduit Box
  const couplerNose = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.14, 0.12),
    mats.steelGalvanized,
  );
  couplerNose.position.set(pedX, 0.24, pedZ - 0.19);
  stationGroup.add(couplerNose);

  const chargerPointLight = new THREE.PointLight(0x22c55e, 0.18, 1.8, 2);
  chargerPointLight.position.set(pedX, 0.96, pedZ - 0.32);
  stationGroup.add(chargerPointLight);

  group.add(stationGroup);

  const setChargingStationState = (charging: boolean, full: boolean) => {
    const hex = charging ? 0x22c55e : full ? 0x38bdf8 : 0xf59e0b;
    chargerLedMat.color.setHex(hex);
    chargerLedMat.emissive.setHex(hex);
    chargerLedMat.emissiveIntensity = charging ? 3.0 : 1.4;
    chargerPointLight.color.setHex(hex);
    chargerPointLight.intensity = charging ? 0.75 : 0.18;
  };

  const dispose = () => {
    const geos = new Set<THREE.BufferGeometry>();
    group.traverse((obj) => {
      if (
        (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) &&
        obj.geometry
      ) {
        geos.add(obj.geometry);
      }
    });
    geos.forEach((g) => g.dispose());
    roofDeckMat.dispose();
    trailMat.dispose();
    holeExtraMats.forEach((m) => m.dispose());
    holeExtraTexs.forEach((t) => t.dispose());
    mats.dispose();
  };

  return {
    group,
    materials: mats,
    securityCam,
    setRoomLightsOn,
    setSecurityPanTilt,
    updateDashedTrail,
    syncBalls,
    syncBoxes,
    setChargingStationState,
    dispose,
  };
}
