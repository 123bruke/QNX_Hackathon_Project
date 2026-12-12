import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWarehouseObstacles } from '../warehouse/facilityLayout';
import { getCollectionBinObstacle } from '../warehouse/boxesAndBin';
import { createInitialRobotPose } from '../warehouse/navigation';
import {
  BATTERY_CHARGE_FULL_SEC,
  BATTERY_FULL_RUNTIME_STD_SEC,
  CHARGING_STATION,
  formatBatteryDuration,
  getChargeRemainingSec,
  getChargingStationObstacle,
  getDischargeRemainingSec,
  isNearChargingStation,
  simulateAutonomousDocking,
  stepBatteryAndCharging,
} from './batteryAndCharging';

test('full battery runtime exceeds 3 hours and 50% charge finishes in 30 seconds at charging station', () => {
  assert.ok(
    BATTERY_FULL_RUNTIME_STD_SEC > 3 * 3600,
    `expected full runtime > 3h, got ${BATTERY_FULL_RUNTIME_STD_SEC}s`,
  );
  assert.equal(BATTERY_CHARGE_FULL_SEC, 60);
  assert.equal(getChargeRemainingSec(0), 60);
  assert.equal(getChargeRemainingSec(50), 30);
  assert.equal(getChargeRemainingSec(100), 0);

  const stdRuntime = getDischargeRemainingSec(100, 'std');
  assert.ok(stdRuntime > 3 * 3600);
  assert.equal(formatBatteryDuration(stdRuntime), '3h12m');
  assert.equal(formatBatteryDuration(getChargeRemainingSec(50)), '30s');
});

test('charging station at door end charges robot at 100%/60s when near and stops at 100%', () => {
  const dockedPose = {
    x: CHARGING_STATION.dockX,
    z: CHARGING_STATION.dockZ,
    heading: 0,
    wheelSpin: 0,
    steerAngle: 0,
  };
  assert.equal(isNearChargingStation(dockedPose.x, dockedPose.z), true);

  let pct = 50;
  let chargingFlag = false;
  for (let i = 0; i < 30; i++) {
    const res = stepBatteryAndCharging(
      pct,
      'std',
      dockedPose,
      { driving: false, armMoving: false, headlightsOn: false, lidarActive: true },
      1.0,
    );
    pct = res.percent;
    chargingFlag = res.isCharging;
  }
  assert.equal(chargingFlag || pct >= 99.9, true);
  assert.ok(Math.abs(pct - 100) < 0.01, `expected 100% after 30s from 50%, got ${pct}`);
});

test('autonomous one-click charge drives robot from spawn and far aisle safely into charging station', () => {
  const obstacles = [
    ...buildWarehouseObstacles(),
    getCollectionBinObstacle(),
    getChargingStationObstacle(),
  ];

  // 1. From default spawn
  const spawnPose = createInitialRobotPose();
  const res1 = simulateAutonomousDocking(spawnPose, obstacles, 14);
  assert.equal(res1.arrived, true, `expected arrival from spawn, final dist=${Math.hypot(res1.pose.x - CHARGING_STATION.dockX, res1.pose.z - CHARGING_STATION.dockZ)}`);
  assert.equal(isNearChargingStation(res1.pose.x, res1.pose.z), true);

  // 2. From deep warehouse aisle behind packing table
  const farPose = { x: -4.2, z: -3.0, heading: 0, wheelSpin: 0, steerAngle: 0 };
  const res2 = simulateAutonomousDocking(farPose, obstacles, 20);
  assert.equal(res2.arrived, true, `expected arrival from deep aisle, final dist=${Math.hypot(res2.pose.x - CHARGING_STATION.dockX, res2.pose.z - CHARGING_STATION.dockZ)}`);
});
