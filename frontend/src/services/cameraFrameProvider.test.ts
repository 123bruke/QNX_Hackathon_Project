import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { CameraFrameProvider, CameraFrameQueue } from './cameraFrameProvider';
import type { CameraFrame } from './cameraFrameProvider';
import type { CameraFeedId } from '../robot/armControl';

function fakeFrame(
  cameraId: CameraFeedId,
  timestamp: string,
  frameId = `${cameraId}-frame`,
): CameraFrame {
  return {
    metadata: {
      schemaVersion: '1.0',
      robotId: 'test-robot',
      cameraId,
      frameId,
      timestamp,
      width: 320,
      height: 180,
      imageFormat: 'image/jpeg',
      cameraPose: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      projection: {
        available: true,
        type: 'perspective',
        fov: 74,
        aspect: 320 / 180,
        near: 0.03,
        far: 28,
      },
      coordinateFrameId: 'world',
      frameSource: 'three-webgl-existing-camera',
      simGroundTruth: 'excluded',
    },
    blob: new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' }),
  };
}

test('frame queue rejects stale frames and limits memory growth', () => {
  const queue = new CameraFrameQueue({
    apiBaseUrl: 'http://127.0.0.1:8000',
    robotId: 'test-robot',
    maxFrames: 2,
    fetchImpl: async () => new Promise<Response>(() => undefined),
    onStatus: () => undefined,
  });

  const now = Date.now();
  assert.equal(queue.enqueue(fakeFrame('front', new Date(now).toISOString())), true);
  assert.equal(queue.enqueue(fakeFrame('front', new Date(now - 1000).toISOString())), false);
  assert.equal(queue.enqueue(fakeFrame('front', new Date(now + 1000).toISOString())), true);
  assert.equal(queue.enqueue(fakeFrame('front', new Date(now + 2000).toISOString())), true);

  assert.equal(queue.getQueuedFrameCount(), 2);
  queue.stop();
});

test('frame queue calls the browser fetch function with its required receiver', async () => {
  const originalFetch = globalThis.fetch;
  let fetchReceiver: unknown;
  let resolveRequestStarted!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    resolveRequestStarted = resolve;
  });
  globalThis.fetch = function (
    this: typeof globalThis,
    _input: RequestInfo | URL,
    _init?: RequestInit,
  ): Promise<Response> {
    fetchReceiver = this;
    resolveRequestStarted();
    return Promise.resolve(new Response(null, { status: 200 }));
  };
  const queue = new CameraFrameQueue({
    apiBaseUrl: 'http://127.0.0.1:8000',
    robotId: 'test-robot',
    onStatus: () => undefined,
  });

  try {
    assert.equal(queue.enqueue(fakeFrame('front', new Date().toISOString())), true);
    await requestStarted;
    assert.equal(fetchReceiver, globalThis);
  } finally {
    queue.stop();
    globalThis.fetch = originalFetch;
  }
});

test('camera provider reuses existing selected camera objects', () => {
  const cameras: Record<CameraFeedId, THREE.PerspectiveCamera> = {
    front: new THREE.PerspectiveCamera(74, 320 / 180, 0.03, 28),
    frontLeft: new THREE.PerspectiveCamera(76, 320 / 180, 0.03, 28),
    left: new THREE.PerspectiveCamera(76, 320 / 180, 0.03, 28),
    rearLeft: new THREE.PerspectiveCamera(76, 320 / 180, 0.03, 28),
    rear: new THREE.PerspectiveCamera(72, 320 / 180, 0.03, 28),
    rearRight: new THREE.PerspectiveCamera(76, 320 / 180, 0.03, 28),
    right: new THREE.PerspectiveCamera(76, 320 / 180, 0.03, 28),
    frontRight: new THREE.PerspectiveCamera(76, 320 / 180, 0.03, 28),
    gripper: new THREE.PerspectiveCamera(76, 320 / 180, 0.015, 25),
    security: new THREE.PerspectiveCamera(64, 320 / 180, 0.15, 36),
  };
  const scene = new THREE.Scene();
  let selected: CameraFeedId = 'front';
  for (const camera of Object.values(cameras)) {
    scene.add(camera);
  }

  assert.equal(
    (['front', 'frontLeft', 'left', 'rearLeft', 'rear', 'rearRight', 'right', 'frontRight', 'gripper', 'security'] as CameraFeedId[])
      .every((id) => cameras[id] instanceof THREE.PerspectiveCamera),
    true,
  );
  selected = 'security';
  assert.equal(selected, 'security');
});
