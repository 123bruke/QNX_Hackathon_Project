import { parseNormalizedInstruction } from '../contracts/task';
import type { NormalizedInstruction } from '../contracts/task';

export type SpeechTranscriptionErrorCode =
  | 'empty_audio'
  | 'unsupported_audio_type'
  | 'audio_too_large'
  | 'recording_too_short'
  | 'recording_too_long'
  | 'invalid_audio'
  | 'stt_unavailable'
  | 'stt_timeout'
  | 'stt_provider_error'
  | 'invalid_stt_response'
  | 'network_error'
  | 'timeout'
  | 'invalid_response'
  | 'cancelled';

export class SpeechTranscriptionError extends Error {
  readonly code: SpeechTranscriptionErrorCode;
  readonly retryable: boolean;

  constructor(
    code: SpeechTranscriptionErrorCode,
    message: string,
    retryable = false,
  ) {
    super(message);
    this.name = 'SpeechTranscriptionError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface SpeechTranscription {
  transcript: string;
  language: string | null;
  confidence: number | null;
  provider: string;
  model: string;
  processingDurationMs: number;
  timestamp: string;
  normalization: NormalizedInstruction | null;
}

export interface AudioValidationLimits {
  maxAudioBytes: number;
  minDurationMs: number;
  maxDurationMs: number;
}

export const DEFAULT_AUDIO_LIMITS: AudioValidationLimits = {
  maxAudioBytes: 10 * 1024 * 1024,
  minDurationMs: 250,
  maxDurationMs: 60_000,
};

export const ALLOWED_AUDIO_MIME_TYPES = [
  'audio/aac',
  'audio/flac',
  'audio/m4a',
  'audio/mp3',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/wave',
  'audio/webm',
  'audio/x-flac',
  'audio/x-m4a',
  'audio/x-wav',
] as const;

export interface SpeechTranscriptionClientOptions {
  apiBaseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  limits?: Partial<AudioValidationLimits>;
}

export function normalizeAudioMimeType(mimeType: string): string {
  return (mimeType || '').split(';', 1)[0].trim().toLowerCase();
}

export function audioValidationError(
  audio: Blob,
  durationMs: number,
  limits: AudioValidationLimits,
): SpeechTranscriptionError | null {
  const mimeType = normalizeAudioMimeType(audio.type);
  if (!(ALLOWED_AUDIO_MIME_TYPES as readonly string[]).includes(mimeType)) {
    return new SpeechTranscriptionError(
      'unsupported_audio_type',
      `Unsupported audio type: ${mimeType || 'unknown'}`,
    );
  }
  if (audio.size === 0) {
    return new SpeechTranscriptionError('empty_audio', 'Recording is empty');
  }
  if (audio.size > limits.maxAudioBytes) {
    return new SpeechTranscriptionError(
      'audio_too_large',
      `Recording exceeds ${limits.maxAudioBytes} bytes`,
    );
  }
  if (!Number.isFinite(durationMs) || durationMs < limits.minDurationMs) {
    return new SpeechTranscriptionError(
      'recording_too_short',
      `Recording is shorter than ${limits.minDurationMs} ms`,
    );
  }
  if (durationMs > limits.maxDurationMs) {
    return new SpeechTranscriptionError(
      'recording_too_long',
      `Recording exceeds ${limits.maxDurationMs} ms`,
    );
  }
  return null;
}

function filenameFor(audio: Blob): string {
  const mimeType = normalizeAudioMimeType(audio.type);
  const extension =
    mimeType === 'audio/mp4' || mimeType === 'audio/m4a' || mimeType === 'audio/x-m4a'
      ? 'm4a'
      : mimeType === 'audio/ogg'
        ? 'ogg'
        : mimeType === 'audio/wav' || mimeType === 'audio/wave' || mimeType === 'audio/x-wav'
          ? 'wav'
          : mimeType === 'audio/mpeg' || mimeType === 'audio/mp3'
            ? 'mp3'
            : 'webm';
  return `recording.${extension}`;
}

function mapStatusToCode(status: number): SpeechTranscriptionErrorCode {
  switch (status) {
    case 413:
      return 'audio_too_large';
    case 415:
      return 'unsupported_audio_type';
    case 422:
      return 'invalid_audio';
    case 503:
      return 'stt_unavailable';
    case 504:
      return 'stt_timeout';
    default:
      return 'stt_provider_error';
  }
}

const KNOWN_ERROR_CODES: readonly SpeechTranscriptionErrorCode[] = [
  'empty_audio',
  'unsupported_audio_type',
  'audio_too_large',
  'recording_too_short',
  'recording_too_long',
  'invalid_audio',
  'stt_unavailable',
  'stt_timeout',
  'stt_provider_error',
  'invalid_stt_response',
  'network_error',
  'timeout',
  'invalid_response',
  'cancelled',
];

function isKnownCode(value: string): value is SpeechTranscriptionErrorCode {
  return (KNOWN_ERROR_CODES as readonly string[]).includes(value);
}

async function errorFromResponse(
  response: Response,
): Promise<SpeechTranscriptionError> {
  let code = mapStatusToCode(response.status);
  let message = `Speech service returned HTTP ${response.status}`;
  try {
    const payload = (await response.json()) as { detail?: unknown };
    const detail = payload?.detail;
    if (typeof detail === 'string') {
      message = detail;
    } else if (typeof detail === 'object' && detail !== null) {
      const record = detail as { code?: unknown; message?: unknown };
      if (typeof record.code === 'string' && isKnownCode(record.code)) {
        code = record.code;
      }
      if (typeof record.message === 'string') {
        message = record.message;
      }
    }
  } catch {
    code = mapStatusToCode(response.status);
  }
  return new SpeechTranscriptionError(code, message, response.status >= 500);
}

function parseTranscription(value: unknown): SpeechTranscription {
  if (typeof value !== 'object' || value === null) {
    throw new SpeechTranscriptionError(
      'invalid_response',
      'Speech service returned an invalid response',
    );
  }
  const record = value as Record<string, unknown>;
  const validLanguage =
    record.language === null || typeof record.language === 'string';
  const validConfidence =
    record.confidence === null ||
    (typeof record.confidence === 'number' &&
      Number.isFinite(record.confidence) &&
      record.confidence >= 0 &&
      record.confidence <= 1);
  if (
    typeof record.transcript !== 'string' ||
    !validLanguage ||
    !validConfidence ||
    typeof record.provider !== 'string' ||
    typeof record.model !== 'string' ||
    typeof record.processingDurationMs !== 'number' ||
    !Number.isFinite(record.processingDurationMs) ||
    record.processingDurationMs < 0 ||
    typeof record.timestamp !== 'string' ||
    !Number.isFinite(Date.parse(record.timestamp))
  ) {
    throw new SpeechTranscriptionError(
      'invalid_response',
      'Speech service returned an invalid response',
    );
  }
  let normalization: NormalizedInstruction | null = null;
  if (record.normalization !== undefined && record.normalization !== null) {
    try {
      normalization = parseNormalizedInstruction(record.normalization);
    } catch {
      throw new SpeechTranscriptionError(
        'invalid_response',
        'Speech service returned an invalid normalization',
      );
    }
  }
  return {
    transcript: record.transcript,
    language: record.language as string | null,
    confidence: record.confidence as number | null,
    provider: record.provider,
    model: record.model,
    processingDurationMs: record.processingDurationMs,
    timestamp: record.timestamp,
    normalization,
  };
}

export class SpeechTranscriptionClient {
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly limits: AudioValidationLimits;

  constructor(options: SpeechTranscriptionClientOptions) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 1;
    this.retryDelayMs = options.retryDelayMs ?? 300;
    this.sleep =
      options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.limits = { ...DEFAULT_AUDIO_LIMITS, ...options.limits };
  }

  async transcribe(audio: Blob, durationMs: number): Promise<SpeechTranscription> {
    const validationError = audioValidationError(audio, durationMs, this.limits);
    if (validationError) {
      throw validationError;
    }

    let attempt = 0;
    for (;;) {
      try {
        return await this.request(audio, durationMs);
      } catch (error) {
        const transcriptionError =
          error instanceof SpeechTranscriptionError
            ? error
            : new SpeechTranscriptionError(
                'network_error',
                'Speech service could not be reached',
                true,
              );
        if (!transcriptionError.retryable || attempt >= this.maxRetries) {
          throw transcriptionError;
        }
        attempt += 1;
        await this.sleep(this.retryDelayMs * attempt);
      }
    }
  }

  private async request(
    audio: Blob,
    durationMs: number,
  ): Promise<SpeechTranscription> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const form = new FormData();
    form.append('audio', audio, filenameFor(audio));
    form.append('durationMs', String(Math.round(durationMs)));

    try {
      const response = await this.fetchImpl(
        `${this.apiBaseUrl}/api/v1/speech/transcriptions`,
        { method: 'POST', body: form, signal: controller.signal },
      );
      if (!response.ok) {
        throw await errorFromResponse(response);
      }
      return parseTranscription(await response.json());
    } catch (error) {
      if (error instanceof SpeechTranscriptionError) {
        throw error;
      }
      const name =
        typeof error === 'object' && error !== null && 'name' in error
          ? String((error as { name: unknown }).name)
          : '';
      if (controller.signal.aborted || name === 'AbortError') {
        throw new SpeechTranscriptionError(
          'timeout',
          'Speech service timed out',
          true,
        );
      }
      throw new SpeechTranscriptionError(
        'network_error',
        'Speech service could not be reached',
        true,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
