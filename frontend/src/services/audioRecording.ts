export type AudioRecordingErrorCode =
  | 'unsupported_browser'
  | 'permission_denied'
  | 'microphone_unavailable'
  | 'recorder_failure'
  | 'empty_recording'
  | 'cancelled';

export class AudioRecordingError extends Error {
  readonly code: AudioRecordingErrorCode;

  constructor(code: AudioRecordingErrorCode, message: string) {
    super(message);
    this.name = 'AudioRecordingError';
    this.code = code;
  }
}

export interface AudioRecording {
  blob: Blob;
  durationMs: number;
  mimeType: string;
}

export const SUPPORTED_AUDIO_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
] as const;

interface MediaStreamTrackLike {
  stop(): void;
}

interface MediaStreamLike {
  getTracks(): MediaStreamTrackLike[];
}

interface MediaRecorderEventLike {
  data: Blob;
}

export interface MediaRecorderLike {
  state: 'inactive' | 'recording' | 'paused';
  mimeType: string;
  ondataavailable: ((event: MediaRecorderEventLike) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: { error?: Error }) => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

export type GetUserMedia = (
  constraints: MediaStreamConstraints,
) => Promise<MediaStreamLike>;

export type CreateMediaRecorder = (
  stream: MediaStreamLike,
  options?: MediaRecorderOptions,
) => MediaRecorderLike;

export interface VoiceRecorderOptions {
  getUserMedia?: GetUserMedia;
  createMediaRecorder?: CreateMediaRecorder;
  now?: () => number;
  timesliceMs?: number;
  mimeTypes?: readonly string[];
}

type PendingStop = {
  resolve: (recording: AudioRecording) => void;
  reject: (error: AudioRecordingError) => void;
};

function defaultGetUserMedia(): GetUserMedia | undefined {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return undefined;
  const mediaDevices = navigator.mediaDevices;
  if (typeof mediaDevices.getUserMedia !== 'function') return undefined;
  return (constraints) =>
    mediaDevices.getUserMedia(constraints) as unknown as Promise<MediaStreamLike>;
}

function defaultCreateMediaRecorder(): CreateMediaRecorder | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return (stream, options) =>
    new MediaRecorder(stream as unknown as MediaStream, options) as unknown as MediaRecorderLike;
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    return String((error as { name: unknown }).name);
  }
  return '';
}

function mapCaptureError(error: unknown): AudioRecordingError {
  const name = errorName(error);
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new AudioRecordingError(
      'permission_denied',
      'Microphone permission was denied',
    );
  }
  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    name === 'OverconstrainedError'
  ) {
    return new AudioRecordingError(
      'microphone_unavailable',
      'No microphone is available',
    );
  }
  return new AudioRecordingError(
    'recorder_failure',
    'Microphone recording could not be started',
  );
}

function pickMimeType(
  candidates: readonly string[],
): string | undefined {
  if (typeof MediaRecorder !== 'undefined') {
    const supported = candidates.find((candidate) =>
      MediaRecorder.isTypeSupported(candidate),
    );
    if (supported) return supported;
    if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm';
    return undefined;
  }
  return candidates[0];
}

export class VoiceRecorder {
  private readonly getUserMedia: GetUserMedia | undefined;
  private readonly createMediaRecorder: CreateMediaRecorder | undefined;
  private readonly now: () => number;
  private readonly timesliceMs: number;
  private readonly mimeCandidates: readonly string[];

  private stream: MediaStreamLike | null = null;
  private recorder: MediaRecorderLike | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private recorderMime = 'audio/webm';
  private pendingStop: PendingStop | null = null;
  private cancelled = false;

  constructor(options: VoiceRecorderOptions = {}) {
    this.getUserMedia = options.getUserMedia ?? defaultGetUserMedia();
    this.createMediaRecorder =
      options.createMediaRecorder ?? defaultCreateMediaRecorder();
    this.now = options.now ?? (() => Date.now());
    this.timesliceMs = options.timesliceMs ?? 250;
    this.mimeCandidates = options.mimeTypes ?? SUPPORTED_AUDIO_MIME_TYPES;
  }

  static isSupported(): boolean {
    return Boolean(defaultGetUserMedia() && defaultCreateMediaRecorder());
  }

  get isSupported(): boolean {
    return Boolean(this.getUserMedia && this.createMediaRecorder);
  }

  get isRecording(): boolean {
    return this.recorder !== null && this.recorder.state === 'recording';
  }

  get elapsedMs(): number {
    return this.recorder === null ? 0 : Math.max(0, this.now() - this.startedAt);
  }

  async start(): Promise<void> {
    if (!this.getUserMedia || !this.createMediaRecorder) {
      throw new AudioRecordingError(
        'unsupported_browser',
        'Audio recording is not supported by this browser',
      );
    }
    if (this.recorder !== null && this.recorder.state !== 'inactive') {
      throw new AudioRecordingError(
        'recorder_failure',
        'A recording is already in progress',
      );
    }

    this.chunks = [];
    this.cancelled = false;
    this.pendingStop = null;

    let stream: MediaStreamLike;
    try {
      stream = await this.getUserMedia({ audio: true });
    } catch (error) {
      throw mapCaptureError(error);
    }
    if (this.cancelled) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const mimeType = pickMimeType(this.mimeCandidates);
    let recorder: MediaRecorderLike;
    try {
      recorder = this.createMediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      throw new AudioRecordingError(
        'recorder_failure',
        'MediaRecorder could not be created',
      );
    }

    this.stream = stream;
    this.recorder = recorder;
    this.recorderMime = recorder.mimeType || mimeType || 'audio/webm';
    this.startedAt = this.now();
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };
    recorder.onstop = () => this.handleStop();
    recorder.onerror = () => {
      this.failPending(
        new AudioRecordingError('recorder_failure', 'Audio recording failed'),
      );
    };

    try {
      recorder.start(this.timesliceMs);
    } catch (error) {
      this.stopTracks();
      this.recorder = null;
      throw mapCaptureError(error);
    }
  }

  stop(): Promise<AudioRecording> {
    const recorder = this.recorder;
    if (recorder === null || recorder.state === 'inactive') {
      return Promise.reject(
        new AudioRecordingError('recorder_failure', 'No active recording to stop'),
      );
    }
    return new Promise<AudioRecording>((resolve, reject) => {
      this.pendingStop = { resolve, reject };
      try {
        recorder.stop();
      } catch {
        this.pendingStop = null;
        this.stopTracks();
        this.recorder = null;
        reject(
          new AudioRecordingError('recorder_failure', 'Recording could not be stopped'),
        );
      }
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.chunks = [];
    const recorder = this.recorder;
    if (recorder !== null && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        this.stopTracks();
      }
    } else {
      this.stopTracks();
    }
    this.recorder = null;
    const pending = this.pendingStop;
    this.pendingStop = null;
    pending?.reject(
      new AudioRecordingError('cancelled', 'Recording was cancelled'),
    );
  }

  private handleStop(): void {
    const durationMs = Math.max(0, this.now() - this.startedAt);
    const mimeType = this.recorderMime;
    const blob = new Blob(this.chunks, { type: mimeType });
    const cancelled = this.cancelled;
    const pending = this.pendingStop;

    this.chunks = [];
    this.pendingStop = null;
    this.recorder = null;
    this.stopTracks();

    if (cancelled) {
      pending?.reject(
        new AudioRecordingError('cancelled', 'Recording was cancelled'),
      );
      return;
    }
    if (blob.size === 0) {
      pending?.reject(
        new AudioRecordingError('empty_recording', 'Recording captured no audio'),
      );
      return;
    }
    pending?.resolve({ blob, durationMs, mimeType });
  }

  private failPending(error: AudioRecordingError): void {
    const pending = this.pendingStop;
    this.pendingStop = null;
    this.chunks = [];
    this.recorder = null;
    this.stopTracks();
    pending?.reject(error);
  }

  private stopTracks(): void {
    const stream = this.stream;
    this.stream = null;
    stream?.getTracks().forEach((track) => track.stop());
  }
}
