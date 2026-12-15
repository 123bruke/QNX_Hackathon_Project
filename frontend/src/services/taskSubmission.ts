import { DEFAULT_ROBOT_ID } from '../contracts/robotState';
import { parseTaskRecord } from '../contracts/task';
import type { TaskRecord } from '../contracts/task';

export interface TaskSubmissionClientOptions {
  apiBaseUrl: string;
  robotId?: string;
  fetchImpl?: typeof fetch;
}

export interface TaskSubmissionOptions {
  modality?: 'text' | 'voice';
  language?: string | null;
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

  submit(
    instruction: string,
    options: TaskSubmissionOptions = {},
  ): Promise<TaskRecord> {
    const body: Record<string, string> = { instruction };
    if (options.modality === 'voice') {
      body.inputModality = 'voice';
    }
    if (options.language) {
      body.language = options.language;
    }
    return this.post('/tasks', body);
  }

  clarify(taskId: string, response: string): Promise<TaskRecord> {
    return this.post(`/tasks/${encodeURIComponent(taskId)}/clarifications`, {
      response,
    });
  }

  confirmNormalization(
    taskId: string,
    canonicalEnglish?: string,
  ): Promise<TaskRecord> {
    return this.post(
      `/tasks/${encodeURIComponent(taskId)}/confirm-normalization`,
      {
        confirmed: true,
        ...(canonicalEnglish ? { canonicalEnglish } : {}),
      },
    );
  }

  approve(taskId: string): Promise<TaskRecord> {
    return this.post(`/tasks/${encodeURIComponent(taskId)}/approve`);
  }

  cancel(taskId: string): Promise<TaskRecord> {
    return this.post(`/tasks/${encodeURIComponent(taskId)}/cancel`);
  }

  execute(taskId: string): Promise<Record<string, unknown>> {
    return this.postRaw(`/tasks/${encodeURIComponent(taskId)}/execute`, {});
  }

  tick(taskId: string): Promise<Record<string, unknown>> {
    return this.postRaw(`/tasks/${encodeURIComponent(taskId)}/tick`, {});
  }

  pause(taskId: string): Promise<Record<string, unknown>> {
    return this.postRaw(`/tasks/${encodeURIComponent(taskId)}/pause`, {});
  }

  workflow(taskId: string): Promise<Record<string, unknown>> {
    return this.getRaw(`/tasks/${encodeURIComponent(taskId)}/workflow`);
  }

  private async postRaw(path: string, body?: object): Promise<Record<string, unknown>> {
    const response = await this.fetchImpl(
      `${this.apiBaseUrl}/api/v1/robots/${encodeURIComponent(this.robotId)}${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    if (!response.ok) {
      throw new Error(`Workflow service returned HTTP ${response.status}`);
    }
    return response.json() as Promise<Record<string, unknown>>;
  }

  private async getRaw(path: string): Promise<Record<string, unknown>> {
    const response = await this.fetchImpl(
      `${this.apiBaseUrl}/api/v1/robots/${encodeURIComponent(this.robotId)}${path}`,
    );
    if (!response.ok) {
      throw new Error(`Workflow service returned HTTP ${response.status}`);
    }
    return response.json() as Promise<Record<string, unknown>>;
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
