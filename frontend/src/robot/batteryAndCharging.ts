import { ObstacleBox, WAREHOUSE_DIMS } from '../warehouse/facilityLayout';
import { RobotPose, stepVehicleMotionWithCollision } from '../warehouse/navigation';

export type BatteryPowerMode = 'std' | 'eco';

export interface ChargingStationSpec {
  id: string;
  pedestalX: number;
  pedestalZ: number;
  width: number;
  depth: number;
  height: number;
  dockX: number;
  dockZ: number;
  approachX: number;
  approachZ: number;
  chargeRadius: number;
  dockStopRadius: number;
}

// Placed cleanly at the end of the front door section (immediately east of the personnel door)
export const CHARGING_STATION: ChargingStationSpec = {
  id: 'charging-station-door-end',
  pedestalX: -0.05,
  pedestalZ: 6.58,
  width: 0.88,
  depth: 0.36,
  height: 1.16,
  dockX: -0.05,
  dockZ: 5.72,
  approachX: -0.05,
  approachZ: 4.55,
  chargeRadius: 0.72,
  dockStopRadius: 0.36,
};

// Over 3 hours of active runtime on a single full charge (192 min = 3h 12m standard, 4h eco)
export const BATTERY_FULL_RUNTIME_STD_SEC = 11520;
export const BATTERY_FULL_RUNTIME_ECO_SEC = 14400;

// 1 minute (60s) to charge 0% -> 100%; 50% -> 100% takes exactly 30s
export const BATTERY_CHARGE_FULL_SEC = 60;
export const BATTERY_CHARGE_RATE_PCT_PER_SEC = 100 / BATTERY_CHARGE_FULL_SEC;

export interface BatteryTelemetry {
  percent: number; // 0..100
  powerMode: BatteryPowerMode;
  isCharging: boolean;
  isDepleted: boolean;
  remainingRuntimeSec: number;
  chargeRemainingSec: number;
}

export interface AutoDockWaypoint {
  x: number;
  z: number;
}

export function getChargingStationObstacle(): ObstacleBox {
  const s = CHARGING_STATION;
  return {
    id: s.id,
    minX: s.pedestalX - s.width * 0.5,
    maxX: s.pedestalX + s.width * 0.5,
    minZ: s.pedestalZ - s.depth * 0.5,
    maxZ: s.pedestalZ + s.depth * 0.5,
    height: s.height,
    kind: 'pallet',
  };
}

export function isNearChargingStation(x: number, z: number): boolean {
  return (
    Math.hypot(x - CHARGING_STATION.dockX, z - CHARGING_STATION.dockZ) <=
    CHARGING_STATION.chargeRadius
  );
}

export function getChargeRemainingSec(percent: number): number {
  const clamped = Math.max(0, Math.min(100, percent));
  return ((100 - clamped) / 100) * BATTERY_CHARGE_FULL_SEC;
}

export function getDischargeRemainingSec(
  percent: number,
  mode: BatteryPowerMode,
): number {
  const clamped = Math.max(0, Math.min(100, percent));
  const fullSec =
    mode === 'eco' ? BATTERY_FULL_RUNTIME_ECO_SEC : BATTERY_FULL_RUNTIME_STD_SEC;
  return (clamped / 100) * fullSec;
}

export function formatBatteryDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const totalMin = Math.round(s / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}m`;
}

export function adjustBatteryPercent(percent: number, delta: number): number {
  return Math.max(0, Math.min(100, Math.round((percent + delta) * 10) / 10));
}

export function stepBatteryAndCharging(
  percent: number,
  powerMode: BatteryPowerMode,
  pose: RobotPose,
  activity: {
    driving: boolean;
    armMoving: boolean;
    headlightsOn: boolean;
    lidarActive: boolean;
  },
  dt: number,
): BatteryTelemetry {
  const nearStation = isNearChargingStation(pose.x, pose.z);
  let nextPct = Math.max(0, Math.min(100, percent));

  if (nearStation) {
    nextPct = Math.min(100, nextPct + BATTERY_CHARGE_RATE_PCT_PER_SEC * dt);
  } else if (nextPct > 0) {
    const fullSec =
      powerMode === 'eco'
        ? BATTERY_FULL_RUNTIME_ECO_SEC
        : BATTERY_FULL_RUNTIME_STD_SEC;
    // Weighted active load factor (~1.0x during active drive/arm use so runtime exceeds 3 hours)
    let loadFactor = powerMode === 'eco' ? 0.55 : 0.7;
    if (activity.driving) loadFactor += 0.22;
    if (activity.armMoving) loadFactor += 0.14;
    if (activity.headlightsOn) loadFactor += 0.06;
    if (activity.lidarActive) loadFactor += 0.05;

    const drainPctPerSec = (100 / fullSec) * loadFactor;
    nextPct = Math.max(0, nextPct - drainPctPerSec * dt);
  }

  return {
    percent: nextPct,
    powerMode,
    isCharging: nearStation && nextPct < 99.95,
    isDepleted: nextPct <= 0.01 && !nearStation,
    remainingRuntimeSec: getDischargeRemainingSec(nextPct, powerMode),
    chargeRemainingSec: getChargeRemainingSec(nextPct),
  };
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function planPathToChargingDock(
  startX: number,
  startZ: number,
  obstacles: ObstacleBox[],
): AutoDockWaypoint[] {
  const cellSize = 0.4;
  const minX = -WAREHOUSE_DIMS.halfW + 0.55;
  const maxX = WAREHOUSE_DIMS.halfW - 0.55;
  const minZ = -WAREHOUSE_DIMS.halfD + 0.55;
  const maxZ = WAREHOUSE_DIMS.halfD - 0.65;

  const cols = Math.floor((maxX - minX) / cellSize) + 1;
  const rows = Math.floor((maxZ - minZ) / cellSize) + 1;

  const toCol = (x: number) =>
    Math.max(0, Math.min(cols - 1, Math.round((x - minX) / cellSize)));
  const toRow = (z: number) =>
    Math.max(0, Math.min(rows - 1, Math.round((z - minZ) / cellSize)));
  const toWorldX = (c: number) => minX + c * cellSize;
  const toWorldZ = (r: number) => minZ + r * cellSize;

  const pad = 0.56;
  const blocked = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const wz = toWorldZ(r);
    for (let c = 0; c < cols; c++) {
      const wx = toWorldX(c);
      for (const box of obstacles) {
        if (
          wx >= box.minX - pad &&
          wx <= box.maxX + pad &&
          wz >= box.minZ - pad &&
          wz <= box.maxZ + pad
        ) {
          blocked[r * cols + c] = 1;
          break;
        }
      }
    }
  }

  const sc = toCol(startX);
  const sr = toRow(startZ);
  const gc = toCol(CHARGING_STATION.approachX);
  const gr = toRow(CHARGING_STATION.approachZ);

  // Ensure start & goal approach cells are open
  blocked[sr * cols + sc] = 0;
  blocked[gr * cols + gc] = 0;

  const startIdx = sr * cols + sc;
  const goalIdx = gr * cols + gc;

  const gScore = new Float32Array(cols * rows).fill(Infinity);
  const parent = new Int32Array(cols * rows).fill(-1);
  const closed = new Uint8Array(cols * rows);
  const open: number[] = [startIdx];
  gScore[startIdx] = 0;

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [-1, 1, 1.414],
    [1, -1, 1.414],
    [-1, -1, 1.414],
  ] as const;

  let found = false;
  while (open.length > 0) {
    let bestPos = 0;
    let bestF = Infinity;
    for (let i = 0; i < open.length; i++) {
      const idx = open[i];
      const cr = Math.floor(idx / cols);
      const cc = idx % cols;
      const f = gScore[idx] + Math.hypot(gc - cc, gr - cr);
      if (f < bestF) {
        bestF = f;
        bestPos = i;
      }
    }
    const curr = open.splice(bestPos, 1)[0];
    if (curr === goalIdx) {
      found = true;
      break;
    }
    closed[curr] = 1;
    const cr = Math.floor(curr / cols);
    const cc = curr % cols;

    for (const [dc, dr, cost] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (closed[nIdx] || blocked[nIdx]) continue;
      const tentative = gScore[curr] + cost;
      if (tentative < gScore[nIdx]) {
        parent[nIdx] = curr;
        gScore[nIdx] = tentative;
        if (!open.includes(nIdx)) open.push(nIdx);
      }
    }
  }

  const rawPoints: AutoDockWaypoint[] = [];
  if (found) {
    let trace = goalIdx;
    while (trace !== -1 && trace !== startIdx) {
      const tr = Math.floor(trace / cols);
      const tc = trace % cols;
      rawPoints.push({ x: toWorldX(tc), z: toWorldZ(tr) });
      trace = parent[trace];
    }
    rawPoints.reverse();
  }

  // Thin consecutive dense points and avoid backtracking near approachZ
  const waypoints: AutoDockWaypoint[] = [];
  for (const pt of rawPoints) {
    if (
      Math.hypot(
        pt.x - CHARGING_STATION.approachX,
        pt.z - CHARGING_STATION.approachZ,
      ) < 0.75
    ) {
      continue;
    }
    const prev = waypoints[waypoints.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.z - prev.z) >= 0.85) {
      waypoints.push(pt);
    }
  }
  waypoints.push({
    x: CHARGING_STATION.approachX,
    z: CHARGING_STATION.approachZ,
  });
  waypoints.push({
    x: CHARGING_STATION.dockX,
    z: CHARGING_STATION.dockZ,
  });

  return waypoints;
}

export interface AutoDriveCommand {
  drive: -1 | 0 | 1;
  steer: number;
  waypointIndex: number;
  arrived: boolean;
}

export function stepAutoChargeDrive(
  pose: RobotPose,
  waypoints: AutoDockWaypoint[],
  currentIndex: number,
): AutoDriveCommand {
  const dockDist = Math.hypot(
    pose.x - CHARGING_STATION.dockX,
    pose.z - CHARGING_STATION.dockZ,
  );
  if (dockDist <= CHARGING_STATION.dockStopRadius || waypoints.length === 0) {
    return {
      drive: 0,
      steer: 0,
      waypointIndex: Math.max(0, waypoints.length - 1),
      arrived: true,
    };
  }

  let idx = Math.max(0, Math.min(waypoints.length - 1, currentIndex));
  while (idx < waypoints.length - 1) {
    const wp = waypoints[idx];
    if (Math.hypot(wp.x - pose.x, wp.z - pose.z) < 0.6) {
      idx++;
    } else {
      break;
    }
  }

  // Direct dock lock once inside outer capture ring to guarantee smooth final approach
  if (dockDist < 1.35 && Math.abs(pose.x - CHARGING_STATION.dockX) < 0.65) {
    idx = waypoints.length - 1;
  }

  const target = waypoints[idx];
  const dx = target.x - pose.x;
  const dz = target.z - pose.z;
  const dist = Math.hypot(dx, dz);
  const targetAngle = Math.atan2(dx, dz);

  const forwardErr = normalizeAngle(targetAngle - pose.heading);
  const reverseErr = normalizeAngle(targetAngle - (pose.heading + Math.PI));

  // If overshot close to charging pedestal wall or facing directly away within short range, reverse cleanly
  if (
    (pose.z > CHARGING_STATION.dockZ + 0.08 && Math.abs(forwardErr) > 1.2) ||
    (dist < 2.6 && Math.abs(reverseErr) < 0.85 && Math.abs(forwardErr) > 1.95)
  ) {
    const steer = Math.max(-0.44, Math.min(0.44, -reverseErr * 1.45));
    return {
      drive: -1,
      steer,
      waypointIndex: idx,
      arrived: false,
    };
  }

  // Forward waypoint tracking with bounded Ackermann steering
  const steer = Math.max(-0.44, Math.min(0.44, forwardErr * 1.45));
  return {
    drive: 1,
    steer,
    waypointIndex: idx,
    arrived: false,
  };
}

export function simulateAutonomousDocking(
  startPose: RobotPose,
  obstacles: ObstacleBox[],
  maxSeconds = 20,
): { pose: RobotPose; arrived: boolean; elapsedSec: number } {
  const waypoints = planPathToChargingDock(startPose.x, startPose.z, obstacles);
  let pose = { ...startPose };
  let wpIdx = 0;
  const dt = 0.05;
  const steps = Math.ceil(maxSeconds / dt);

  for (let i = 0; i < steps; i++) {
    const cmd = stepAutoChargeDrive(pose, waypoints, wpIdx);
    wpIdx = cmd.waypointIndex;
    if (cmd.arrived) {
      return { pose, arrived: true, elapsedSec: i * dt };
    }
    const res = stepVehicleMotionWithCollision(
      pose,
      cmd.drive,
      cmd.steer,
      obstacles,
      dt,
    );
    pose = res.pose;
  }

  return {
    pose,
    arrived: isNearChargingStation(pose.x, pose.z),
    elapsedSec: maxSeconds,
  };
}
