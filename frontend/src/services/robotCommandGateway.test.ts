import assert from 'node:assert/strict';
import test from 'node:test';
import { RobotCommandGatewayClient } from './robotCommandGateway';

const controlStatus = {
  robotId: 'robot-1',
  mode: 'MANUAL',
  ownerId: null,
  stateFresh: true,
  reason: null,
  activeCommandId: null,
};

test('requests manual takeover through the control gateway', async () => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const client = new RobotCommandGatewayClient({
    apiBaseUrl: 'http://localhost:8000',
    robotId: 'robot-1',
    isRobotStateFresh: () => true,
    onControlStatus: () => undefined,
    onCommand: () => undefined,
    onUnavailable: (error) => {
      throw error;
    },
    fetchImpl: async (input, init) => {
      requests.push({
        url: String(input),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(JSON.stringify(controlStatus), { status: 200 });
    },
  });

  await client.requestManualTakeover();

  assert.equal(requests[0].url.endsWith('/control-mode'), true);
  assert.deepEqual(requests[0].body, { mode: 'MANUAL', ownerId: null });
});

test('submits a bounded stop command to the backend', async () => {
  let submitted: Record<string, unknown> | undefined;
  const client = new RobotCommandGatewayClient({
    apiBaseUrl: 'http://localhost:8000',
    robotId: 'robot-1',
    isRobotStateFresh: () => true,
    onControlStatus: () => undefined,
    onCommand: () => undefined,
    onUnavailable: (error) => {
      throw error;
    },
    fetchImpl: async (_input, init) => {
      submitted = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response('{}', { status: 202 });
    },
  });

  await client.submitStop();

  assert.equal(submitted?.kind, 'stop');
  assert.equal(submitted?.robotId, 'robot-1');
  assert.equal(typeof submitted?.sequenceNumber, 'number');
});
