import { DEFAULT_ROBOT_ID } from '../contracts/robotState';
import type { CameraFeedId, JointId } from '../robot/armControl';

export type RemoteControlCommand =
  | { kind: 'heartbeat' }
  | { kind: 'drive'; direction: -1 | 0 | 1 }
  | { kind: 'steer'; direction: -1 | 1 }
  | { kind: 'stop' | 'hold_end' | 'toggle_headlights' | 'toggle_room_lights' | 'toggle_lidar' | 'reset_home' }
  | { kind: 'joint_hold_start'; joint: JointId; direction: -1 | 1 }
  | { kind: 'security_hold_start'; axis: 'pan' | 'tilt'; direction: -1 | 1 }
  | { kind: 'select_joint'; joint: JointId }
  | { kind: 'select_camera'; camera: CameraFeedId };

export type RemoteControlEvent = RemoteControlCommand & {
  sequence: number;
  timestamp: string;
};

interface RemoteControlPollerOptions {
  apiBaseUrl: string;
  robotId?: string;
  pollIntervalMs?: number;
  onCommand: (command: RemoteControlEvent) => void;
  onConnection: (connected: boolean) => void;
  onError: (error: Error) => void;
}

const JOINTS: readonly JointId[] = ['J1', 'J2', 'J3', 'J4', 'J5', 'G'];
const CAMERAS: readonly CameraFeedId[] = [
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
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isJoint(value: unknown): value is JointId {
  return typeof value === 'string' && JOINTS.includes(value as JointId);
}

function isCamera(value: unknown): value is CameraFeedId {
  return typeof value === 'string' && CAMERAS.includes(value as CameraFeedId);
}

function isDirection(value: unknown): value is -1 | 0 | 1 {
  return value === -1 || value === 0 || value === 1;
}

function isRemoteCommand(value: unknown): value is RemoteControlCommand {
  if (!isRecord(value) || typeof value.kind !== 'string') return false;
  switch (value.kind) {
    case 'heartbeat':
    case 'stop':
    case 'hold_end':
    case 'toggle_headlights':
    case 'toggle_room_lights':
    case 'toggle_lidar':
    case 'reset_home':
      return true;
    case 'drive':
      return isDirection(value.direction);
    case 'steer':
      return value.direction === -1 || value.direction === 1;
    case 'joint_hold_start':
      return isJoint(value.joint) && (value.direction === -1 || value.direction === 1);
    case 'security_hold_start':
      return (
        (value.axis === 'pan' || value.axis === 'tilt') &&
        (value.direction === -1 || value.direction === 1)
      );
    case 'select_joint':
      return isJoint(value.joint);
    case 'select_camera':
      return isCamera(value.camera);
    default:
      return false;
  }
}

function parseEvent(value: unknown): RemoteControlEvent {
  if (!isRecord(value)) throw new Error('Remote-control server returned an invalid event');
  const { sequence, timestamp, ...command } = value;
  if (
    typeof sequence !== 'number' ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    typeof timestamp !== 'string' ||
    !Number.isFinite(Date.parse(timestamp)) ||
    !isRemoteCommand(command)
  ) {
    throw new Error('Remote-control server returned an invalid event');
  }
  return { ...command, sequence, timestamp };
}

export class RemoteControlPoller {
  private readonly apiBaseUrl: string;
  private readonly robotId: string;
  private readonly pollIntervalMs: number;
  private readonly options: RemoteControlPollerOptions;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sequence = -1;
  private inFlight = false;
  private stopped = false;
  private lastError: string | null = null;
  private lastConnection: boolean | null = null;

  constructor(options: RemoteControlPollerOptions) {
    this.options = options;
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.robotId = options.robotId?.trim() || DEFAULT_ROBOT_ID;
    this.pollIntervalMs = Math.max(100, options.pollIntervalMs ?? 150);
  }

  start(): void {
    if (this.timer !== null || this.stopped) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), this.pollIntervalMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private async poll(): Promise<void> {
    if (this.stopped || this.inFlight) return;
    this.inFlight = true;
    try {
      const response = await fetch(
        `${this.apiBaseUrl}/api/v1/robots/${encodeURIComponent(this.robotId)}/remote/commands?after=${this.sequence}`,
      );
      if (!response.ok) {
        throw new Error(`Remote-control polling failed (HTTP ${response.status})`);
      }
      const body: unknown = await response.json();
      if (
        !isRecord(body) ||
        !Array.isArray(body.events) ||
        typeof body.latestSequence !== 'number' ||
        !Number.isSafeInteger(body.latestSequence) ||
        typeof body.controllerConnected !== 'boolean'
      ) {
        throw new Error('Remote-control server returned an invalid response');
      }
      if (body.latestSequence < this.sequence) {
        this.sequence = 0;
        this.lastConnection = null;
        this.options.onConnection(false);
        return;
      }
      for (const rawEvent of body.events) {
        const event = parseEvent(rawEvent);
        if (event.sequence <= this.sequence) continue;
        this.sequence = event.sequence;
        if (event.kind !== 'heartbeat') this.options.onCommand(event);
      }
      this.sequence = Math.max(this.sequence, body.latestSequence);
      this.lastError = null;
      if (this.lastConnection !== body.controllerConnected) {
        this.lastConnection = body.controllerConnected;
        this.options.onConnection(body.controllerConnected);
      }
    } catch (error) {
      if (this.stopped) return;
      const detail =
        error instanceof Error ? error.message : 'Unexpected remote-control polling error';
      if (detail !== this.lastError) {
        this.lastError = detail;
        this.options.onError(new Error(detail));
      }
    } finally {
      this.inFlight = false;
    }
  }
}
