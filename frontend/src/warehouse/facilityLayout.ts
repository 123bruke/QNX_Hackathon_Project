export interface ObstacleBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  kind: 'wall' | 'column' | 'rack' | 'table' | 'pallet' | 'room';
}

export interface RackSpec {
  id: string;
  x: number;
  z: number;
  length: number;
  depth: number;
  height: number;
  rotY: number;
  bays: number;
  levels: number;
  style: 'pallet' | 'bins';
}

export interface TableSpec {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotY: number;
  kind: 'packing' | 'staging' | 'supply';
}

export interface PalletStackSpec {
  id: string;
  x: number;
  z: number;
  rotY: number;
  cols: number;
  rows: number;
  layers: number;
  wrapped?: boolean;
}

export const WAREHOUSE_DIMS = {
  width: 18.0, // x: -9.0 .. +9.0
  depth: 14.0, // z: -7.0 .. +7.0
  halfW: 9.0,
  halfD: 7.0,
  eaveY: 6.2,
  ridgeY: 7.4,
  cmuHeight: 3.6,
  wallThickness: 0.24,
  bayDoor: {
    centerX: -4.2,
    z: 7.0,
    width: 3.6,
    height: 3.85,
  },
  manDoor: {
    centerX: -1.45,
    z: 7.0,
    width: 1.05,
    height: 2.25,
  },
  storageRoom: {
    minX: -9.0,
    maxX: -6.4,
    minZ: -7.0,
    maxZ: -4.2,
    height: 3.4,
  },
  securityCam: {
    x: 8.55,
    y: 5.2,
    z: 6.45,
    baseYaw: 0.88, // -Z faces (-0.77, -0.64) across entire warehouse toward (-1, 1, -1.5)
    basePitch: -0.34,
  },
  robotSpawn: {
    x: -2.2,
    z: 3.8,
    heading: Math.PI * 0.94, // facing into warehouse toward packing table & racks
  },
} as const;

export const INTERIOR_COLUMNS: { x: number; z: number }[] = [
  { x: -4.2, z: -3.5 },
  { x: 3.3, z: -3.5 },
  { x: 3.3, z: 3.2 },
];

export const RACK_SPECS: RackSpec[] = [
  // Left Wall Tall Pallet Racks (Images 2, 5, 6)
  {
    id: 'rack-left-wall',
    x: -8.32,
    z: -0.75,
    length: 5.6,
    depth: 1.05,
    height: 3.85,
    rotY: Math.PI / 2,
    bays: 3,
    levels: 3,
    style: 'pallet',
  },
  // Back Wall Tall Pallet Racks (Images 2, 5, 6)
  {
    id: 'rack-back-wall',
    x: -0.8,
    z: -6.32,
    length: 9.2,
    depth: 1.08,
    height: 3.9,
    rotY: 0,
    bays: 4,
    levels: 3,
    style: 'pallet',
  },
  // Center-Right Double Steel Bin Racks (Images 3, 6, 7)
  {
    id: 'rack-center-bins-a',
    x: 5.0,
    z: -2.2,
    length: 4.2,
    depth: 0.72,
    height: 2.35,
    rotY: Math.PI / 2,
    bays: 3,
    levels: 4,
    style: 'bins',
  },
  {
    id: 'rack-center-bins-b',
    x: 5.82,
    z: -2.2,
    length: 4.2,
    depth: 0.72,
    height: 2.35,
    rotY: Math.PI / 2,
    bays: 3,
    levels: 4,
    style: 'bins',
  },
  // Right Wall Bin Rack (Image 6 far right)
  {
    id: 'rack-right-wall',
    x: 8.42,
    z: -1.4,
    length: 4.6,
    depth: 0.85,
    height: 2.45,
    rotY: Math.PI / 2,
    bays: 3,
    levels: 4,
    style: 'bins',
  },
];

export const TABLE_SPECS: TableSpec[] = [
  // Central Butcher-Block Packaging Table with Tape Machine (Images 4, 6, 7)
  {
    id: 'table-packing-main',
    x: -1.9,
    z: -1.3,
    width: 2.8,
    depth: 1.15,
    height: 0.94,
    rotY: 0,
    kind: 'packing',
  },
  // Low White Box Staging Table (Images 5, 6, 7)
  {
    id: 'table-staging-low',
    x: 1.65,
    z: 0.95,
    width: 2.7,
    depth: 1.18,
    height: 0.56,
    rotY: 0,
    kind: 'staging',
  },
  // Left Wall Packaging Supply Bench + Wall Tape/Bubble Dispensers (Images 2 & 6)
  {
    id: 'table-supply-left',
    x: -8.45,
    z: 3.9,
    width: 0.86,
    depth: 2.4,
    height: 0.9,
    rotY: 0,
    kind: 'supply',
  },
];

export const PALLET_STACKS: PalletStackSpec[] = [
  // Front-right free-standing shipping pallets (Images 3 & 6)
  { id: 'pallet-fr-1', x: 4.5, z: 2.8, rotY: 0.08, cols: 2, rows: 2, layers: 2 },
  { id: 'pallet-fr-2', x: 6.2, z: 3.4, rotY: -0.05, cols: 2, rows: 2, layers: 2 },
  { id: 'pallet-fr-3', x: 7.4, z: 2.2, rotY: 0.04, cols: 2, rows: 2, layers: 1, wrapped: true },
  // Near back-right & left corners
  { id: 'pallet-br-1', x: 6.8, z: -5.6, rotY: 0, cols: 2, rows: 2, layers: 2, wrapped: true },
  { id: 'pallet-bl-1', x: -5.6, z: -2.2, rotY: 0.02, cols: 2, rows: 2, layers: 2, wrapped: true },
];

export const HIGH_BAY_LIGHTS: { x: number; y: number; z: number }[] = [
  { x: -4.5, y: 5.55, z: -3.2 },
  { x: 0.0, y: 5.75, z: -3.2 },
  { x: 4.5, y: 5.55, z: -3.2 },
  { x: -4.5, y: 5.55, z: 0.6 },
  { x: 0.0, y: 5.75, z: 0.6 },
  { x: 4.5, y: 5.55, z: 0.6 },
  { x: -4.5, y: 5.55, z: 4.2 },
  { x: 0.0, y: 5.75, z: 4.2 },
  { x: 4.5, y: 5.55, z: 4.2 },
];

export function buildWarehouseObstacles(): ObstacleBox[] {
  const obstacles: ObstacleBox[] = [];

  // Storage corner enclosure (back-left)
  obstacles.push({
    id: 'storage-room',
    minX: WAREHOUSE_DIMS.storageRoom.minX,
    maxX: WAREHOUSE_DIMS.storageRoom.maxX,
    minZ: WAREHOUSE_DIMS.storageRoom.minZ,
    maxZ: WAREHOUSE_DIMS.storageRoom.maxZ,
    height: WAREHOUSE_DIMS.storageRoom.height,
    kind: 'room',
  });

  // Interior structural H-columns
  for (let i = 0; i < INTERIOR_COLUMNS.length; i++) {
    const c = INTERIOR_COLUMNS[i];
    obstacles.push({
      id: `col-${i}`,
      minX: c.x - 0.16,
      maxX: c.x + 0.16,
      minZ: c.z - 0.16,
      maxZ: c.z + 0.16,
      height: WAREHOUSE_DIMS.eaveY,
      kind: 'column',
    });
  }

  // Racks (taking rotY ~ 0 or PI/2 into account)
  for (const r of RACK_SPECS) {
    const rotated = Math.abs(Math.sin(r.rotY)) > 0.7;
    const spanX = rotated ? r.depth : r.length;
    const spanZ = rotated ? r.length : r.depth;
    obstacles.push({
      id: r.id,
      minX: r.x - spanX / 2,
      maxX: r.x + spanX / 2,
      minZ: r.z - spanZ / 2,
      maxZ: r.z + spanZ / 2,
      height: r.height,
      kind: 'rack',
    });
  }

  // Packing & Staging Tables
  for (const t of TABLE_SPECS) {
    const rotated = Math.abs(Math.sin(t.rotY)) > 0.7;
    const spanX = rotated ? t.depth : t.width;
    const spanZ = rotated ? t.width : t.depth;
    obstacles.push({
      id: t.id,
      minX: t.x - spanX / 2,
      maxX: t.x + spanX / 2,
      minZ: t.z - spanZ / 2,
      maxZ: t.z + spanZ / 2,
      height: t.height,
      kind: 'table',
    });
  }

  // Floor Pallets
  for (const p of PALLET_STACKS) {
    obstacles.push({
      id: p.id,
      minX: p.x - 0.62,
      maxX: p.x + 0.62,
      minZ: p.z - 0.62,
      maxZ: p.z + 0.62,
      height: 0.2 + p.layers * 0.42,
      kind: 'pallet',
    });
  }

  return obstacles;
}

export function getTableSurfaceHeight(
  x: number,
  z: number,
  obstacles: ObstacleBox[],
): number {
  let maxSurface = 0;
  for (const obstacle of obstacles) {
    if (
      obstacle.kind === 'table' &&
      x >= obstacle.minX &&
      x <= obstacle.maxX &&
      z >= obstacle.minZ &&
      z <= obstacle.maxZ
    ) {
      maxSurface = Math.max(maxSurface, obstacle.height);
    }
  }
  return maxSurface;
}
