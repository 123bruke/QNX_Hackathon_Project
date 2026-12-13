import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskSubmissionClient } from './taskSubmission';

const taskResponse = {
  taskId: 'task-123',
  robotId: 'robot-1',
  originalInstruction: '  ضع الصندوق الأحمر في الحاوية الزرقاء  ',
  clarificationResponses: [],
  status: 'NEEDS_CLARIFICATION',
  plan: null,
  clarificationQuestion: 'Which blue container?',
  errorCode: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

test('submits the exact instruction as UTF-8 JSON and parses the response', async () => {
  let url = '';
  let body: Record<string, unknown> | undefined;
  const client = new TaskSubmissionClient({
    apiBaseUrl: 'http://localhost:8000/',
    robotId: 'robot-1',
    fetchImpl: async (input, init) => {
      url = String(input);
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify(taskResponse), { status: 201 });
    },
  });

  const result = await client.submit(taskResponse.originalInstruction);

  assert.equal(url, 'http://localhost:8000/api/v1/robots/robot-1/tasks');
  assert.deepEqual(body, { instruction: taskResponse.originalInstruction });
  assert.equal(result.originalInstruction, taskResponse.originalInstruction);
  assert.equal(result.status, 'NEEDS_CLARIFICATION');
});

test('sends voice modality and language hints with the instruction', async () => {
  let body: Record<string, unknown> | undefined;
  const client = new TaskSubmissionClient({
    apiBaseUrl: 'http://localhost:8000',
    robotId: 'robot-1',
    fetchImpl: async (_input, init) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify(taskResponse), { status: 201 });
    },
  });

  await client.submit('ضع الصندوق الأحمر في الحاوية الزرقاء', {
    modality: 'voice',
    language: 'ar',
  });

  assert.deepEqual(body, {
    instruction: 'ضع الصندوق الأحمر في الحاوية الزرقاء',
    inputModality: 'voice',
    language: 'ar',
  });
});

test('confirms normalization with an edited canonical English instruction', async () => {
  let url = '';
  let body: Record<string, unknown> | undefined;
  const client = new TaskSubmissionClient({
    apiBaseUrl: 'http://localhost:8000',
    robotId: 'robot-1',
    fetchImpl: async (input, init) => {
      url = String(input);
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify(taskResponse), { status: 200 });
    },
  });

  await client.confirmNormalization('task-123', 'Place the red box in the blue bin');

  assert.equal(
    url,
    'http://localhost:8000/api/v1/robots/robot-1/tasks/task-123/confirm-normalization',
  );
  assert.deepEqual(body, {
    confirmed: true,
    canonicalEnglish: 'Place the red box in the blue bin',
  });
});
