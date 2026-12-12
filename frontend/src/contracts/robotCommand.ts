import { JOINT_LIMITS } from '../robot/armControl';
import type { ArmState } from './robotState';

export type ControlMode = 'MANUAL' | 'AUTONOMOUS' | 'STOPPED' | 'FAULT';
export type CommandExecutionStatus =
  | 'EXECUTING'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';
export type CommandAcknowledgementStatus =
  | 'QUEUED'
  | 'DISPATCHED'
  | CommandExecutionStatus
  | 'EXPIRED';

export interface CommandBase {
  commandId: string;
  robotId: string;
  taskId: string;
  ownerId: string;
  sequenceNumber: number;
  timestamp: string;
  expiresAt: string;
}

export interface DriveCommand extends CommandBase {
  kind: 'drive';
  driveInput: -1 | 0 | 1;
  durationMs: number;
}

export interface SteeringCommand extends CommandBase {
  kind: 'steer';
  steeringAngleRad: number;
  durationMs: number;
}

export interface ArmJointCommand extends CommandBase {
  kind: 'arm_joints';
  jointTargets: ArmState['jointPositionsRad'];
  durationMs: number;
}

export interface GripperCommand extends CommandBase {
  kind: 'gripper';
  openingRatio: number;
  durationMs: number;
}

export interface StopCommand extends CommandBase {
  kind: 'stop';
  reason: string;
}

export type RobotCommand =
  | DriveCommand
  | SteeringCommand
  | ArmJointCommand
  | GripperCommand
  | StopCommand;

export interface ControlStatus {
  robotId: string;
  mode: ControlMode;
  ownerId: string | null;
  stateFresh: boolean;
  reason: string | null;
  activeCommandId: string | null;
}

export interface CommandAcknowledgement {
  commandId: string;
  robotId: string;
  sequenceNumber: number;
  status: CommandAcknowledgementStatus;
  timestamp: string;
  detail: string | null;
}

export function validateCommandAcknowledgement(
  value: unknown,
  command: RobotCommand,
): CommandAcknowledgement {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Backend returned an invalid command acknowledgement');
  }
  const acknowledgement = value as Record<string, unknown>;
  const allowedStatuses = [
    'QUEUED',
    'DISPATCHED',
    'EXECUTING',
    'COMPLETED',
    'REJECTED',
    'CANCELLED',
    'EXPIRED',
  ] as const;
  if (
    acknowledgement.commandId !== command.commandId ||
    acknowledgement.robotId !== command.robotId ||
    acknowledgement.sequenceNumber !== command.sequenceNumber ||
    typeof acknowledgement.status !== 'string' ||
    !allowedStatuses.includes(
      acknowledgement.status as (typeof allowedStatuses)[number],
    ) ||
    typeof acknowledgement.timestamp !== 'string' ||
    !Number.isFinite(Date.parse(acknowledgement.timestamp)) ||
    (acknowledgement.detail !== null && typeof acknowledgement.detail !== 'string')
  ) {
    throw new Error('Backend returned an invalid command acknowledgement');
  }
  return {
    commandId: command.commandId,
    robotId: command.robotId,
    sequenceNumber: command.sequenceNumber,
    status: acknowledgement.status as CommandAcknowledgementStatus,
    timestamp: acknowledgement.timestamp,
    detail: acknowledgement.detail as string | null,
  };
}

export interface CommandDispatchResponse {
  mode: ControlMode;
  command: RobotCommand | null;
  acknowledgement: CommandAcknowledgement | null;
}

export interface CommandExecutionResult {
  status: Exclude<CommandExecutionStatus, 'EXECUTING'>;
  detail?: string;
}

const CONTROL_MODES: readonly ControlMode[] = [
  'MANUAL',
  'AUTONOMOUS',
  'STOPPED',
  'FAULT',
];

export function validateControlStatus(
  value: unknown,
  expectedRobotId: string,
): ControlStatus {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Backend returned an invalid control status');
  }
  const status = value as Record<string, unknown>;
  if (
    status.robotId !== expectedRobotId ||
    !CONTROL_MODES.includes(status.mode as ControlMode) ||
    typeof status.stateFresh !== 'boolean' ||
    (status.ownerId !== null && typeof status.ownerId !== 'string') ||
    (status.reason !== null && typeof status.reason !== 'string') ||
    (status.activeCommandId !== null && typeof status.activeCommandId !== 'string')
  ) {
    throw new Error('Backend returned an invalid control status');
  }
  return {
    robotId: expectedRobotId,
    mode: status.mode as ControlMode,
    ownerId: status.ownerId as string | null,
    stateFresh: status.stateFresh,
    reason: status.reason as string | null,
    activeCommandId: status.activeCommandId as string | null,
  };
}

export function validateRobotCommand(
  value: unknown,
  expectedRobotId: string,
  nowMs = Date.now(),
): RobotCommand {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Backend returned an invalid command');
  }
  const command = value as Record<string, unknown>;
  if (
    typeof command.commandId !== 'string' ||
    command.commandId.length === 0 ||
    command.robotId !== expectedRobotId ||
    typeof command.taskId !== 'string' ||
    command.taskId.length === 0 ||
    typeof command.ownerId !== 'string' ||
    command.ownerId.length === 0 ||
    typeof command.sequenceNumber !== 'number' ||
    !Number.isSafeInteger(command.sequenceNumber) ||
    command.sequenceNumber < 1 ||
    typeof command.timestamp !== 'string' ||
    typeof command.expiresAt !== 'string'
  ) {
    throw new Error('Backend returned an invalid command envelope');
  }

  const timestampMs = Date.parse(command.timestamp);
  const expiresAtMs = Date.parse(command.expiresAt);
  if (
    !Number.isFinite(timestampMs) ||
    !Number.isFinite(expiresAtMs) ||
    timestampMs > nowMs + 5000 ||
    nowMs - timestampMs > 10000 ||
    expiresAtMs <= nowMs ||
    expiresAtMs <= timestampMs ||
    expiresAtMs - timestampMs > 5000
  ) {
    throw new Error('Command timestamp or expiration is invalid');
  }

  switch (command.kind) {
    case 'drive':
      if (
        typeof command.driveInput !== 'number' ||
        ![-1, 0, 1].includes(command.driveInput) ||
        !isDuration(command.durationMs, 2000)
      ) {
        throw new Error('Drive command exceeds supported input or duration limits');
      }
      break;
    case 'steer':
      if (
        typeof command.steeringAngleRad !== 'number' ||
        !Number.isFinite(command.steeringAngleRad) ||
        command.steeringAngleRad < -0.44 ||
        command.steeringAngleRad > 0.44 ||
        !isDuration(command.durationMs, 2000)
      ) {
        throw new Error('Steering command exceeds simulation limits');
      }
      break;
    case 'arm_joints': {
      if (!isDuration(command.durationMs, 5000)) {
        throw new Error('Arm command duration exceeds the allowed limit');
      }
      const targets = command.jointTargets;
      if (typeof targets !== 'object' || targets === null) {
        throw new Error('Arm command is missing joint targets');
      }
      const jointTargets = targets as Record<string, unknown>;
      for (const joint of ['J1', 'J2', 'J3', 'J4', 'J5'] as const) {
        const target = jointTargets[joint];
        const limits = JOINT_LIMITS[joint];
        if (
          typeof target !== 'number' ||
          !Number.isFinite(target) ||
          target < limits.min ||
          target > limits.max
        ) {
          throw new Error(`${joint} target exceeds simulation joint limits`);
        }
      }
      break;
    }
    case 'gripper':
      if (
        typeof command.openingRatio !== 'number' ||
        !Number.isFinite(command.openingRatio) ||
        command.openingRatio < 0 ||
        command.openingRatio > 1 ||
        !isDuration(command.durationMs, 2000)
      ) {
        throw new Error('Gripper command exceeds simulation limits');
      }
      break;
    case 'stop':
      if (typeof command.reason !== 'string') {
        throw new Error('Stop command reason must be text');
      }
      break;
    default:
      throw new Error('Command kind is not supported');
  }

  return value as RobotCommand;
}

function isDuration(value: unknown, maximum: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= maximum
  );
}
