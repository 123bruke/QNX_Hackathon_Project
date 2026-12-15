import * as THREE from 'three';
import type { CameraFeedId } from '../robot/armControl';

export type CameraFrameFormat = 'image/jpeg';

export interface CameraFrameMetadata {
  schemaVersion: '1.0';
  robotId: string;
  cameraId: CameraFeedId;
  frameId: string;
  timestamp: string;
  width: number;
  height: number;
  imageFormat: CameraFrameFormat;
  cameraPose: {
    position: [number, number, number];
    quaternion: [number, number, number, number];
  };
  projection: {
    available: boolean;
    type: 'perspective';
    fov: number;
    aspect: number;
    near: number;
    far: number;
  };
  coordinateFrameId: 'world';
  frameSource: 'three-webgl-existing-camera';
  simGroundTruth: 'excluded';
}

export interface CameraFrame {
  metadata: CameraFrameMetadata;
  blob: Blob;
}

export interface CameraDebugStatus {
  availableCameraIds: CameraFeedId[];
  selectedCameraId: CameraFeedId;
  captureStatus: 'capturing' | 'idle' | 'error';
  frameFreshnessMs: number | null;
  width: number | null;
  height: number | null;
  queuedFrames: number;
  transportError: string | null;
  frameSource: 'three-webgl-existing-camera';
  transportStatus: 'connected' | 'disconnected' | 'error';
}

export interface CameraFrameProviderOptions {
  robotId: string;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  getSelectedCamera: () => CameraFeedId;
  getCamera: (id: CameraFeedId) => THREE.PerspectiveCamera;
  availableCameraIds: CameraFeedId[];
  width?: number;
  height?: number;
  jpegQuality?: number;
  onStatus?: (status: CameraDebugStatus) => void;
  onError?: (error: unknown) => void;
}

export class CameraFrameProvider {
  readonly width: number;
  readonly height: number;
  readonly availableCameraIds: CameraFeedId[];

  private readonly robotId: string;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly getSelectedCamera: () => CameraFeedId;
  private readonly getCamera: (id: CameraFeedId) => THREE.PerspectiveCamera;
  private readonly jpegQuality: number;
  private readonly onStatus?: (status: CameraDebugStatus) => void;
  private readonly onError?: (error: unknown) => void;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly pixels: Uint8Array;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private frameCounter = 0;
  private lastCapturedAt: number | null = null;
  private captureStatus: CameraDebugStatus['captureStatus'] = 'idle';

  constructor(options: CameraFrameProviderOptions) {
    this.robotId = options.robotId;
    this.renderer = options.renderer;
    this.scene = options.scene;
    this.getSelectedCamera = options.getSelectedCamera;
    this.getCamera = options.getCamera;
    this.availableCameraIds = [...options.availableCameraIds];
    this.width = options.width ?? 320;
    this.height = options.height ?? 180;
    this.jpegQuality = options.jpegQuality ?? 0.72;
    this.onStatus = options.onStatus;
    this.onError = options.onError;
    this.renderTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
      depthBuffer: true,
      stencilBuffer: false,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    });
    this.pixels = new Uint8Array(this.width * this.height * 4);
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    const context = this.canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Camera frame 2D canvas is unavailable');
    this.context = context;
  }

  async capture(): Promise<CameraFrame | null> {
    const cameraId = this.getSelectedCamera();
    const camera = this.getCamera(cameraId);
    if (!camera.parent) {
      this.captureStatus = 'error';
      this.reportStatus();
      return null;
    }

    const previousTarget = this.renderer.getRenderTarget();
    const previousViewport = this.renderer.getViewport(new THREE.Vector4());
    const previousScissor = this.renderer.getScissor(new THREE.Vector4());
    const previousScissorTest = this.renderer.getScissorTest();
    const previousAutoClear = this.renderer.autoClear;

    try {
      camera.updateWorldMatrix(true, false);
      this.renderer.setRenderTarget(this.renderTarget);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, this.width, this.height);
      this.renderer.autoClear = true;
      this.renderer.clear();
      this.renderer.render(this.scene, camera);
      this.renderer.readRenderTargetPixels(
        this.renderTarget,
        0,
        0,
        this.width,
        this.height,
        this.pixels,
      );

      const image = this.context.createImageData(this.width, this.height);
      for (let y = 0; y < this.height; y += 1) {
        const sourceRow = (this.height - 1 - y) * this.width * 4;
        const targetRow = y * this.width * 4;
        image.data.set(this.pixels.subarray(sourceRow, sourceRow + this.width * 4), targetRow);
      }
      this.context.putImageData(image, 0, 0);
      this.renderer.setRenderTarget(previousTarget);
      this.renderer.setViewport(previousViewport);
      this.renderer.setScissor(previousScissor);
      this.renderer.setScissorTest(previousScissorTest);
      this.renderer.autoClear = previousAutoClear;
      const blob = await new Promise<Blob>((resolve, reject) => {
        this.canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error('Empty camera frame'))),
          'image/jpeg',
          this.jpegQuality,
        );
      });
      if (blob.size === 0) throw new Error('Empty camera frame');

      const timestampMs = Date.now();
      this.frameCounter += 1;
      this.lastCapturedAt = timestampMs;
      this.captureStatus = 'capturing';
      const position = camera.getWorldPosition(new THREE.Vector3());
      const quaternion = camera.getWorldQuaternion(new THREE.Quaternion());
      return {
        metadata: {
          schemaVersion: '1.0',
          robotId: this.robotId,
          cameraId,
          frameId: `${cameraId}-${timestampMs}-${this.frameCounter}`,
          timestamp: new Date(timestampMs).toISOString(),
          width: this.width,
          height: this.height,
          imageFormat: 'image/jpeg',
          cameraPose: {
            position: [position.x, position.y, position.z],
            quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
          },
          projection: {
            available: true,
            type: 'perspective',
            fov: camera.fov,
            aspect: camera.aspect,
            near: camera.near,
            far: camera.far,
          },
          coordinateFrameId: 'world',
          frameSource: 'three-webgl-existing-camera',
          simGroundTruth: 'excluded',
        },
        blob,
      };
    } catch (error) {
      this.captureStatus = 'error';
      this.onError?.(error);
      return null;
    } finally {
      this.renderer.setRenderTarget(previousTarget);
      this.renderer.setViewport(previousViewport);
      this.renderer.setScissor(previousScissor);
      this.renderer.setScissorTest(previousScissorTest);
      this.renderer.autoClear = previousAutoClear;
      this.reportStatus();
    }
  }

  reportStatus(extra: Partial<CameraDebugStatus> = {}): void {
    this.onStatus?.({
      availableCameraIds: this.availableCameraIds,
      selectedCameraId: this.getSelectedCamera(),
      captureStatus: this.captureStatus,
      frameFreshnessMs: this.lastCapturedAt === null
        ? null
        : Math.max(0, Date.now() - this.lastCapturedAt),
      width: this.width,
      height: this.height,
      queuedFrames: extra.queuedFrames ?? 0,
      transportError: extra.transportError ?? null,
      frameSource: 'three-webgl-existing-camera',
      transportStatus: extra.transportStatus ?? 'disconnected',
    });
  }

  dispose(): void {
    this.renderTarget.dispose();
  }
}

export class CameraFrameQueue {
  private readonly maxFrames: number;
  private readonly apiBaseUrl: string;
  private readonly robotId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onStatus: (status: {
    transportStatus: 'connected' | 'disconnected' | 'error';
    queuedFrames: number;
    transportError: string | null;
  }) => void;
  private readonly frames: CameraFrame[] = [];
  private readonly latestTimestampByCamera = new Map<CameraFeedId, number>();
  private busy = false;
  private stopped = false;

  constructor(options: {
    apiBaseUrl: string;
    robotId: string;
    maxFrames?: number;
    fetchImpl?: typeof fetch;
    onStatus: (status: {
      transportStatus: 'connected' | 'disconnected' | 'error';
      queuedFrames: number;
      transportError: string | null;
    }) => void;
  }) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/$/, '');
    this.robotId = options.robotId;
    this.maxFrames = options.maxFrames ?? 3;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onStatus = options.onStatus;
  }

  enqueue(frame: CameraFrame): boolean {
    if (this.stopped) return false;
    const timestamp = Date.parse(frame.metadata.timestamp);
    const latest = this.latestTimestampByCamera.get(frame.metadata.cameraId);
    if (latest !== undefined && timestamp < latest) return false;
    this.latestTimestampByCamera.set(frame.metadata.cameraId, timestamp);

    this.frames.push(frame);
    while (this.frames.length > this.maxFrames) this.frames.shift();
    this.pruneStale();
    this.onStatus({
      transportStatus: 'connected',
      queuedFrames: this.frames.length,
      transportError: null,
    });
    void this.drain();
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.frames.length = 0;
  }

  getQueuedFrameCount(): number {
    return this.frames.length;
  }

  private pruneStale(): void {
    const now = Date.now();
    for (let i = this.frames.length - 1; i >= 0; i -= 1) {
      const timestamp = Date.parse(this.frames[i].metadata.timestamp);
      if (!Number.isFinite(timestamp) || now - timestamp > 10_000) {
        this.frames.splice(i, 1);
      }
    }
  }

  private async drain(): Promise<void> {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      while (!this.stopped && this.frames.length > 0) {
        this.pruneStale();
        const frame = this.frames.shift();
        if (!frame) break;
        this.onStatus({
          transportStatus: 'connected',
          queuedFrames: this.frames.length,
          transportError: null,
        });
        const form = new FormData();
        form.set('metadata', JSON.stringify(frame.metadata));
        form.set('image', frame.blob, `${frame.metadata.frameId}.jpg`);
        try {
          const response = await this.fetchImpl(
            `${this.apiBaseUrl}/api/v1/robots/${encodeURIComponent(this.robotId)}/camera-frames`,
            { method: 'POST', body: form },
          );
          if (!response.ok) {
            const detail = await response.text();
            throw new Error(`Camera frame rejected (${response.status}): ${detail}`);
          }
          this.onStatus({
            transportStatus: 'connected',
            queuedFrames: this.frames.length,
            transportError: null,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.onStatus({
            transportStatus: 'disconnected',
            queuedFrames: this.frames.length,
            transportError: message,
          });
          this.pruneStale();
          await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
          break;
        }
      }
    } finally {
      this.busy = false;
      if (!this.stopped && this.frames.length > 0) {
        globalThis.setTimeout(() => {
          void this.drain();
        }, 500);
      }
    }
  }
}
