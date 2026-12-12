import {
  DEFAULT_ROBOT_ID,
  ROBOT_STATE_SCHEMA_VERSION,
  clampRobotStateUpdateInterval,
  validateStateUpdateMessage,
} from '../contracts/robotState';
import type { RobotState, StateUpdateMessage } from '../contracts/robotState';

export type RobotStateSyncStatusName =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface RobotStateSyncStatus {
  status: RobotStateSyncStatusName;
  detail?: string;
}

export interface RobotStateSyncOptions {
  apiBaseUrl: string;
  robotId?: string;
  updateIntervalMs: number;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  onStatus: (status: RobotStateSyncStatus) => void;
  sourceSessionId?: string;
}

export const DEFAULT_STATE_SYNC_REQUEST_TIMEOUT_MS = 1500;

let pageSessionId: string | undefined;
const pageSequenceNumbers = new Map<string, number>();

function createSessionId(): string {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected state sync failure';
}

function isValidAcknowledgement(
  value: unknown,
  robotId: string,
  sequenceNumber: number,
): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const acknowledgement = value as Record<string, unknown>;
  return (
    acknowledgement.accepted === true &&
    acknowledgement.robotId === robotId &&
    acknowledgement.sequenceNumber === sequenceNumber &&
    typeof acknowledgement.receivedAt === 'string' &&
    Number.isFinite(Date.parse(acknowledgement.receivedAt))
  );
}

export function createStateUpdateMessage(
  state: RobotState,
  robotId: string,
  sourceSessionId: string,
  sequenceNumber: number,
  timestamp = new Date().toISOString(),
): StateUpdateMessage {
  const message: StateUpdateMessage = {
    schemaVersion: ROBOT_STATE_SCHEMA_VERSION,
    robotId,
    sourceSessionId,
    timestamp,
    sequenceNumber,
    state,
  };
  validateStateUpdateMessage(message);
  return message;
}

export class RobotStatePublisher {
  private readonly apiBaseUrl: string;
  private readonly robotId: string;
  private readonly sourceSessionId: string;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onStatus: (status: RobotStateSyncStatus) => void;
  private inFlight = false;
  private stopped = false;
  private activeRequest: AbortController | null = null;

  constructor(options: RobotStateSyncOptions) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.robotId = options.robotId?.trim() || DEFAULT_ROBOT_ID;
    this.sourceSessionId =
      options.sourceSessionId ??
      (pageSessionId ??= createSessionId());
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? DEFAULT_STATE_SYNC_REQUEST_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onStatus = options.onStatus;
    this.updateIntervalMs = clampRobotStateUpdateInterval(
      String(options.updateIntervalMs),
    );
  }

  readonly updateIntervalMs: number;

  async publish(state: RobotState): Promise<void> {
    if (this.stopped || this.inFlight) return;
    this.inFlight = true;
    const sequenceNumber = (pageSequenceNumbers.get(this.sourceSessionId) ?? 0) + 1;
    pageSequenceNumbers.set(this.sourceSessionId, sequenceNumber);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    this.activeRequest = controller;

    try {
      const message = createStateUpdateMessage(
        state,
        this.robotId,
        this.sourceSessionId,
        sequenceNumber,
      );
      timeoutId = setTimeout(
        () => controller.abort(),
        this.requestTimeoutMs,
      );
      const response = await this.fetchImpl(
        `${this.apiBaseUrl}/api/v1/robots/${encodeURIComponent(this.robotId)}/state`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(message),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        throw new StateSyncHttpError(
          response.status,
          `State update rejected with HTTP ${response.status}`,
        );
      }

      const acknowledgement: unknown = await response.json();
      if (!isValidAcknowledgement(acknowledgement, this.robotId, sequenceNumber)) {
        throw new Error('Backend returned an invalid state update acknowledgement');
      }
      if (!this.stopped) {
        this.onStatus({ status: 'connected' });
      }
    } catch (error) {
      if (!this.stopped) {
        const networkFailure =
          error instanceof TypeError ||
          (error instanceof Error && error.name === 'AbortError');
        const status =
          error instanceof StateSyncHttpError
            ? error.statusCode >= 500
              ? 'disconnected'
              : 'error'
            : networkFailure
              ? 'disconnected'
              : 'error';
        this.onStatus({ status, detail: errorDetail(error) });
      }
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      if (this.activeRequest === controller) this.activeRequest = null;
      this.inFlight = false;
    }
  }

  stop(): void {
    this.stopped = true;
    this.activeRequest?.abort();
  }
}

class StateSyncHttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'StateSyncHttpError';
  }
}
