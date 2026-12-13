export type TaskStatus =
  | 'RECEIVED'
  | 'UNDERSTANDING'
  | 'NEEDS_CLARIFICATION'
  | 'READY_FOR_APPROVAL'
  | 'APPROVED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED';

export type TaskAction =
  | 'locate_target'
  | 'grasp_target'
  | 'navigate_to_destination'
  | 'place_target'
  | 'verify_placement';

export interface TaskObject {
  name: string;
  description: string;
  color: string | null;
  objectClass: string | null;
}

export interface TaskStep {
  action: TaskAction;
  description: string;
  objectRole: 'target' | 'destination' | 'none';
}

export interface TaskPlan {
  taskType: 'pick_and_place';
  targetObject: TaskObject;
  destinationObject: TaskObject;
  requestedActions: TaskAction[];
  orderedSteps: TaskStep[];
}

export interface TaskRecord {
  taskId: string;
  robotId: string;
  originalInstruction: string;
  clarificationResponses: string[];
  status: TaskStatus;
  plan: TaskPlan | null;
  clarificationQuestion: string | null;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

const TASK_STATUSES: readonly TaskStatus[] = [
  'RECEIVED',
  'UNDERSTANDING',
  'NEEDS_CLARIFICATION',
  'READY_FOR_APPROVAL',
  'APPROVED',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
];

const TASK_ACTIONS: readonly TaskAction[] = [
  'locate_target',
  'grasp_target',
  'navigate_to_destination',
  'place_target',
  'verify_placement',
];

export function parseTaskRecord(value: unknown, expectedRobotId: string): TaskRecord {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Backend returned an invalid task record');
  }
  const task = value as Record<string, unknown>;
  if (
    typeof task.taskId !== 'string' ||
    task.robotId !== expectedRobotId ||
    typeof task.originalInstruction !== 'string' ||
    !Array.isArray(task.clarificationResponses) ||
    !task.clarificationResponses.every((response) => typeof response === 'string') ||
    typeof task.status !== 'string' ||
    !TASK_STATUSES.includes(task.status as TaskStatus) ||
    (task.clarificationQuestion !== null &&
      typeof task.clarificationQuestion !== 'string') ||
    (task.errorCode !== null && typeof task.errorCode !== 'string') ||
    typeof task.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(task.createdAt)) ||
    typeof task.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(task.updatedAt))
  ) {
    throw new Error('Backend returned an invalid task record');
  }
  if (task.plan !== null && !isTaskPlan(task.plan)) {
    throw new Error('Backend returned an invalid task plan');
  }
  return {
    taskId: task.taskId,
    robotId: expectedRobotId,
    originalInstruction: task.originalInstruction,
    clarificationResponses: task.clarificationResponses,
    status: task.status as TaskStatus,
    plan: task.plan as TaskPlan | null,
    clarificationQuestion: task.clarificationQuestion as string | null,
    errorCode: task.errorCode as string | null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function isTaskPlan(value: unknown): value is TaskPlan {
  if (typeof value !== 'object' || value === null) return false;
  const plan = value as Record<string, unknown>;
  return (
    plan.taskType === 'pick_and_place' &&
    isTaskObject(plan.targetObject) &&
    isTaskObject(plan.destinationObject) &&
    Array.isArray(plan.requestedActions) &&
    plan.requestedActions.length > 0 &&
    plan.requestedActions.every(
      (action) =>
        typeof action === 'string' && TASK_ACTIONS.includes(action as TaskAction),
    ) &&
    Array.isArray(plan.orderedSteps) &&
    plan.orderedSteps.length > 0 &&
    plan.orderedSteps.every(isTaskStep)
  );
}

function isTaskObject(value: unknown): value is TaskObject {
  if (typeof value !== 'object' || value === null) return false;
  const taskObject = value as Record<string, unknown>;
  return (
    typeof taskObject.name === 'string' &&
    typeof taskObject.description === 'string' &&
    (taskObject.color === null || typeof taskObject.color === 'string') &&
    (taskObject.objectClass === null || typeof taskObject.objectClass === 'string')
  );
}

function isTaskStep(value: unknown): value is TaskStep {
  if (typeof value !== 'object' || value === null) return false;
  const step = value as Record<string, unknown>;
  return (
    typeof step.action === 'string' &&
    TASK_ACTIONS.includes(step.action as TaskAction) &&
    typeof step.description === 'string' &&
    ['target', 'destination', 'none'].includes(String(step.objectRole))
  );
}
