import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CameraFeedId,
  HOME_JOINTS,
  adjustJointValue,
  clampJointValue,
  clampSecurityPan,
  clampSecurityTilt,
  createInitialMotionState,
  cycleCameraFeed,
  stepSteerTarget,
} from './armControl';

test('joint values clamp cleanly to physical limits', () => {
  assert.equal(clampJointValue('J2', 5), 1.42);
  assert.equal(clampJointValue('J2', -5), -0.95);
  assert.equal(clampJointValue('G', 2), 1);
  assert.equal(clampJointValue('G', -1), 0);
});

test('adjustJointValue updates only target joint within bounds', () => {
  const next = adjustJointValue(HOME_JOINTS, 'J1', 0.5);
  assert.equal(next.J1, 0.5);
  assert.equal(next.J2, HOME_JOINTS.J2);
});

test('steering clamps left/right and resets cleanly to center', () => {
  let steer = 0;
  steer = stepSteerTarget(steer, 1);
  steer = stepSteerTarget(steer, 1);
  steer = stepSteerTarget(steer, 1);
  assert.equal(steer, 0.44);
  steer = stepSteerTarget(steer, 0);
  assert.equal(steer, 0);
});

test('camera feed cycles across all 10 cameras (cardinal, diagonal, gripper, security) and PTZ clamps cleanly', () => {
  const s0 = createInitialMotionState();
  assert.equal(s0.activeCam, 'front');
  assert.equal(s0.roomLightsOn, true);
  assert.equal(s0.controlsHidden, false);

  let cam: CameraFeedId = s0.activeCam;
  const visited: string[] = [cam];
  for (let i = 0; i < 10; i++) {
    cam = cycleCameraFeed(cam);
    visited.push(cam);
  }
  assert.deepEqual(visited, [
    'front',
    'frontLeft',
    'left',
    'rearLeft',
    'rear',
    'rearRight',
    'right',
    'frontRight',
    'gripper',
    'security',
    'front',
  ]);

  assert.equal(clampSecurityPan(4), 1.15);
  assert.equal(clampSecurityPan(-4), -1.15);
  assert.equal(clampSecurityTilt(2), 0.35);
  assert.equal(clampSecurityTilt(-2), -0.55);
});
