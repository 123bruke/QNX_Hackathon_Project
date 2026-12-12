import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTaskRecord } from './task';

const record = {
  taskId: 'task-123',
  robotId: 'robot-1',
  originalInstruction: '  የቀይ ሳጥንን ወደ ሰማያዊ ቦታ አስቀምጥ  ',
  clarificationResponses: [],
  status: 'READY_FOR_APPROVAL',
  plan: {
    taskType: 'pick_and_place',
    targetObject: {
      name: 'red box',
      description: 'a small red box',
      color: 'red',
      objectClass: 'box',
    },
    destinationObject: {
      name: 'blue bin',
      description: 'blue collection bin',
      color: 'blue',
      objectClass: 'bin',
    },
    requestedActions: ['grasp_target'],
    orderedSteps: [
      {
        action: 'grasp_target',
        description: 'Pick up the red box',
        objectRole: 'target',
      },
    ],
  },
  clarificationQuestion: null,
  errorCode: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

test('parses typed task records while preserving the original Unicode instruction', () => {
  const task = parseTaskRecord(record, 'robot-1');
  assert.equal(task.originalInstruction, record.originalInstruction);
  assert.equal(task.plan?.targetObject.objectClass, 'box');
});

test('rejects task plans containing unregistered actions', () => {
  const invalid = structuredClone(record);
  invalid.plan.requestedActions = ['execute_arbitrary_code'];
  assert.throws(() => parseTaskRecord(invalid, 'robot-1'), /invalid task plan/);
});
