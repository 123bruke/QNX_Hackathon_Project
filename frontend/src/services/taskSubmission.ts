import { DEFAULT_ROBOT_ID } from '../contracts/robotState';
import { parseTaskRecord } from '../contracts/task';
import type { TaskRecord } from '../contracts/task';

export interface TaskSubmissionClientOptions {
  apiBaseUrl: string;
  robotId?: string;
  fetchImpl?: typeof fetch;
}

export class TaskSubmissionClient {
  private readonly apiBaseUrl: string;
  private readonly robotId: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: TaskSubmissionClientOptions) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.robotId = options.robotId?.trim() || DEFAULT_ROBOT_ID;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  submit(instruction: string): Promise<TaskRecord> {
    return this.post('/tasks', { instruction });
  }

  clarify(taskId: string, response: string): Promise<TaskRecord> {
    return this.post(`/tasks/${encodeURIComponent(taskId)}/clarifications`, {
      response,
    });
  }

  approve(taskId: string): Promise<TaskRecord> {
    return this.post(`/tasks/${encodeURIComponent(taskId)}/approve`);
  }

  cancel(taskId: string): Promise<TaskRecord> {
    return this.post(`/tasks/${encodeURIComponent(taskId)}/cancel`);
  }

  private async post(path: string, body?: object): Promise<TaskRecord> {
    const response = await this.fetchImpl(
      `${this.apiBaseUrl}/api/v1/robots/${encodeURIComponent(this.robotId)}${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(
        `Task service returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
      );
    }
    return parseTaskRecord(await response.json(), this.robotId);
  }
}
