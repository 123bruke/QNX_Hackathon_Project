import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTaskRecord } from './task';

const normalization = {
  originalText: '  ضع الصندوق الأحمر في الحاوية الزرقاء  ',
  inputModality: 'text',
  detectedLanguage: 'ar',
  detectionConfidence: 0.98,
  languageSupported: true,
  canonicalEnglish: 'place box red in container blue',
  detectionProvider: 'heuristic',
  detectionModel: 'script-keyword-v1',
  translationProvider: 'glossary',
  translationModel: 'glossary-v1',
  timestamp: new Date().toISOString(),
  requiresConfirmation: false,
  reviewStatus: 'accepted',
  notes: [],
  errorCode: null,
};

const record = {
  taskId: 'task-123',
  robotId: 'robot-1',
  originalInstruction: normalization.originalText,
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
  normalization,
  clarificationQuestion: null,
  errorCode: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

test('parses typed task records while preserving the original Unicode instruction', () => {
  const task = parseTaskRecord(record, 'robot-1');
  assert.equal(task.originalInstruction, record.originalInstruction);
  assert.equal(task.plan?.targetObject.objectClass, 'box');
  assert.equal(task.normalization?.detectedLanguage, 'ar');
  assert.equal(
    task.normalization?.canonicalEnglish,
    normalization.canonicalEnglish,
  );
});

test('treats a missing normalization as null for older task records', () => {
  const legacy: Record<string, unknown> = structuredClone(record);
  delete legacy.normalization;
  const task = parseTaskRecord(legacy, 'robot-1');
  assert.equal(task.normalization, null);
});

test('rejects normalization records with invalid review statuses', () => {
  const invalid = structuredClone(record);
  invalid.normalization.reviewStatus = 'unknown';
  assert.throws(
    () => parseTaskRecord(invalid, 'robot-1'),
    /invalid normalization record/,
  );
});

test('rejects task plans containing unregistered actions', () => {
  const invalid = structuredClone(record);
  invalid.plan.requestedActions = ['execute_arbitrary_code'];
  assert.throws(() => parseTaskRecord(invalid, 'robot-1'), /invalid task plan/);
});
