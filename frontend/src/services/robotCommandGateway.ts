import { DEFAULT_ROBOT_ID } from '../contracts/robotState';
import {
  validateCommandAcknowledgement,
  validateControlStatus,
  validateRobotCommand,
} from '../contracts/robotCommand';
import type {
  CommandAcknowledgement,
  CommandExecutionResult,
  ControlMode,
  ControlStatus,
  RobotCommand,
} from '../contracts/robotCommand';

export interface RobotCommandGatewayOptions {
  apiBaseUrl: string;
  robotId?: string;
  ownerId?: string;
  pollIntervalMs?: number;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  isRobotStateFresh: () => boolean;
  onControlStatus: (status: ControlStatus) => void;
  onCommand: (
    command: RobotCommand,
    complete: (result: CommandExecutionResult) => void,
  ) => void;
  onAcknowledgement?: (acknowledgement: CommandAcknowledgement) => void;
  onUnavailable: (error: Error) => void;
}

const DEFAULT_POLL_INTERVAL_MS = 200;
const DEFAULT_REQUEST_TIMEOUT_MS = 1500;

function createOwnerId(): string {
  return globalThis.crypto?.randomUUID?.() ??
    `manual-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createCommandId(): string {
  return globalThis.crypto?.randomUUID?.() ??
    `stop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unexpected command gateway failure');
}

export class RobotCommandGatewayClient {
  private readonly apiBaseUrl: string;
  private readonly robotId: string;
  private readonly ownerId: string;
  private readonly pollIntervalMs: number;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly options: RobotCommandGatewayOptions;
  private timer: ReturnType<typeof setInterval> | null = null;
  private pollInFlight = false;
  private stopped = false;
  private activeCommandId: string | null = null;
  private sequenceNumber = 0;

  constructor(options: RobotCommandGatewayOptions) {
    this.options = options;
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.robotId = options.robotId?.trim() || DEFAULT_ROBOT_ID;
    this.ownerId = options.ownerId ?? createOwnerId();
    this.pollIntervalMs = Math.max(100, options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  start(): void {
    if (this.timer !== null || this.stopped) return;
    this.timer = setInterval(() => void this.poll(), this.pollIntervalMs);
    void this.poll();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  async requestManualTakeover(): Promise<void> {
    const response = await this.request(
      `/api/v1/robots/${encodeURIComponent(this.robotId)}/control-mode`,
      {
        method: 'POST',
        body: JSON.stringify({ mode: 'MANUAL', ownerId: null }),
      },
    );
    const status = validateControlStatus(await response.json(), this.robotId);
    this.options.onControlStatus(status);
  }

  async submitStop(reason = 'Manual emergency stop'): Promise<void> {
    const now = Date.now();
    this.sequenceNumber += 1;
    const command: RobotCommand = {
      kind: 'stop',
      commandId: createCommandId(),
      robotId: this.robotId,
      taskId: 'manual-safety',
      ownerId: this.ownerId,
      sequenceNumber: this.sequenceNumber,
      timestamp: new Date(now).toISOString(),
      expiresAt: new Date(now + 2000).toISOString(),
      reason,
    };
    const response = await this.request(
      `/api/v1/robots/${encodeURIComponent(this.robotId)}/commands`,
      {
        method: 'POST',
        body: JSON.stringify(command),
      },
    );
    this.options.onAcknowledgement?.(
      validateCommandAcknowledgement(await response.json(), command),
    );
  }

  private async poll(): Promise<void> {
    if (this.stopped || this.pollInFlight) return;
    this.pollInFlight = true;
    try {
      const response = await this.request(
        `/api/v1/robots/${encodeURIComponent(this.robotId)}/control`,
      );
      const status = validateControlStatus(await response.json(), this.robotId);
      if (this.stopped) return;
      this.options.onControlStatus(status);

      if (status.mode === 'AUTONOMOUS' && !this.options.isRobotStateFresh()) {
        throw new Error('Robot state is stale; autonomous command dispatch is disabled');
      }
      if (
        this.activeCommandId !== null ||
        (status.mode !== 'AUTONOMOUS' && status.mode !== 'STOPPED')
      ) {
        return;
      }

      const dispatchResponse = await this.request(
        `/api/v1/robots/${encodeURIComponent(this.robotId)}/commands/dispatch`,
        {
          method: 'POST',
          body: JSON.stringify({
            ownerId: status.mode === 'AUTONOMOUS' ? status.ownerId : null,
          }),
        },
      );
      const dispatch: unknown = await dispatchResponse.json();
      if (typeof dispatch !== 'object' || dispatch === null) {
        throw new Error('Backend returned an invalid command dispatch response');
      }
      const responseBody = dispatch as Record<string, unknown>;
      if (responseBody.command === null || responseBody.command === undefined) return;

      const command = validateRobotCommand(responseBody.command, this.robotId);
      if (responseBody.acknowledgement !== null) {
        this.options.onAcknowledgement?.(
          validateCommandAcknowledgement(responseBody.acknowledgement, command),
        );
      }
      if (command.kind !== 'stop' && status.mode !== 'AUTONOMOUS') {
        throw new Error('Backend dispatched an autonomous command outside AUTONOMOUS mode');
      }
      this.activeCommandId = command.commandId;
      await this.acknowledge(command, 'EXECUTING');
      if (this.stopped) return;
      try {
        this.options.onCommand(command, (result) => {
          void this.completeCommand(command, result);
        });
      } catch (error) {
        await this.completeCommand(command, {
          status: 'REJECTED',
          detail: toError(error).message,
        });
      }
    } catch (error) {
      if (!this.stopped) this.options.onUnavailable(toError(error));
    } finally {
      this.pollInFlight = false;
    }
  }

  private async completeCommand(
    command: RobotCommand,
    result: CommandExecutionResult,
  ): Promise<void> {
    if (this.activeCommandId !== command.commandId) return;
    try {
      await this.acknowledge(command, result.status, result.detail);
    } catch (error) {
      if (!this.stopped) this.options.onUnavailable(toError(error));
    } finally {
      if (this.activeCommandId === command.commandId) {
        this.activeCommandId = null;
      }
    }
  }

  private async acknowledge(
    command: RobotCommand,
    status: 'EXECUTING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED',
    detail?: string,
  ): Promise<void> {
    const response = await this.request(
      `/api/v1/robots/${encodeURIComponent(this.robotId)}/commands/${encodeURIComponent(command.commandId)}/ack`,
      {
        method: 'POST',
        body: JSON.stringify({
          ownerId: command.ownerId,
          status,
          detail: detail ?? null,
        }),
      },
    );
    this.options.onAcknowledgement?.(
      validateCommandAcknowledgement(await response.json(), command),
    );
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      this.requestTimeoutMs,
    );
    try {
      const response = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...init.headers,
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(
          `Command gateway returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
        );
      }
      return response;
    } finally {
      clearTimeout(timeout);
    }
  }
}
