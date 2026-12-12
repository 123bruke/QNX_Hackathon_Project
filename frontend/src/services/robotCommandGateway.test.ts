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
      return new Response(
        JSON.stringify({
          commandId: submitted.commandId,
          robotId: submitted.robotId,
          sequenceNumber: submitted.sequenceNumber,
          status: 'QUEUED',
          timestamp: new Date().toISOString(),
          detail: null,
        }),
        { status: 202 },
      );
    },
  });

  await client.submitStop();

  assert.equal(submitted?.kind, 'stop');
  assert.equal(submitted?.robotId, 'robot-1');
  assert.equal(typeof submitted?.sequenceNumber, 'number');
});

test('dispatches only with fresh local state and acknowledges execution', async () => {
  const command = {
    kind: 'drive',
    commandId: 'drive-1',
    robotId: 'robot-1',
    taskId: 'task-1',
    ownerId: 'planner-1',
    sequenceNumber: 1,
    timestamp: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 4000).toISOString(),
    driveInput: 1,
    durationMs: 200,
  };
  const acknowledgements: string[] = [];
  let dispatchCount = 0;
  const client = new RobotCommandGatewayClient({
    apiBaseUrl: 'http://localhost:8000',
    robotId: 'robot-1',
    pollIntervalMs: 100,
    isRobotStateFresh: () => true,
    onControlStatus: () => undefined,
    onCommand: (_command, complete) => complete({ status: 'COMPLETED' }),
    onUnavailable: (error) => {
      throw error;
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith('/control')) {
        return new Response(
          JSON.stringify({
            ...controlStatus,
            mode: 'AUTONOMOUS',
            ownerId: 'planner-1',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/commands/dispatch')) {
        dispatchCount += 1;
        return new Response(
          JSON.stringify({
            command,
            acknowledgement: {
              commandId: command.commandId,
              robotId: command.robotId,
              sequenceNumber: command.sequenceNumber,
              status: 'DISPATCHED',
              timestamp: new Date().toISOString(),
              detail: null,
            },
          }),
          { status: 200 },
        );
      }
      const body = JSON.parse(String(init?.body)) as { status: string };
      acknowledgements.push(body.status);
      return new Response(
        JSON.stringify({
          commandId: command.commandId,
          robotId: command.robotId,
          sequenceNumber: command.sequenceNumber,
          status: body.status,
          timestamp: new Date().toISOString(),
          detail: null,
        }),
        { status: 200 },
      );
    },
  });

  client.start();
  for (let attempt = 0; attempt < 50 && !acknowledgements.includes('COMPLETED'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  client.stop();

  assert.equal(dispatchCount, 1);
  assert.deepEqual(acknowledgements, ['EXECUTING', 'COMPLETED']);
});

test('does not dispatch when the local state publisher is stale', async () => {
  let dispatchCount = 0;
  let unavailable = false;
  const client = new RobotCommandGatewayClient({
    apiBaseUrl: 'http://localhost:8000',
    robotId: 'robot-1',
    isRobotStateFresh: () => false,
    onControlStatus: () => undefined,
    onCommand: () => undefined,
    onUnavailable: () => {
      unavailable = true;
    },
    fetchImpl: async (input) => {
      if (String(input).endsWith('/control')) {
        return new Response(
          JSON.stringify({
            ...controlStatus,
            mode: 'AUTONOMOUS',
            ownerId: 'planner-1',
          }),
          { status: 200 },
        );
      }
      dispatchCount += 1;
      return new Response('{}', { status: 200 });
    },
  });

  client.start();
  for (let attempt = 0; attempt < 50 && !unavailable; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  client.stop();

  assert.equal(unavailable, true);
  assert.equal(dispatchCount, 0);
});
