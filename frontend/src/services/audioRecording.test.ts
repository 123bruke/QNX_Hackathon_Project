import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AudioRecordingError,
  VoiceRecorder,
} from './audioRecording';
import type {
  CreateMediaRecorder,
  GetUserMedia,
  MediaRecorderLike,
} from './audioRecording';

class FakeTrack {
  stopped = false;

  stop(): void {
    this.stopped = true;
  }
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}

  getTracks(): FakeTrack[] {
    return this.tracks;
  }
}

class FakeMediaRecorder implements MediaRecorderLike {
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: { error?: Error }) => void) | null = null;

  constructor(options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? 'audio/webm';
  }

  start(): void {
    this.state = 'recording';
  }

  stop(): void {
    this.state = 'inactive';
    this.onstop?.();
  }

  emit(data: Blob): void {
    this.ondataavailable?.({ data });
  }
}

function setup(clock: { value: number }) {
  const track = new FakeTrack();
  const stream = new FakeStream([track]);
  const recorder = new FakeMediaRecorder();
  const getUserMedia: GetUserMedia = async () => stream;
  const createMediaRecorder: CreateMediaRecorder = (_stream, options) => {
    recorder.mimeType = options?.mimeType ?? 'audio/webm';
    return recorder;
  };
  const voiceRecorder = new VoiceRecorder({
    getUserMedia,
    createMediaRecorder,
    now: () => clock.value,
    mimeTypes: ['audio/webm;codecs=opus'],
  });
  return { voiceRecorder, recorder, track };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof AudioRecordingError);
    assert.equal(error.code, code);
    return true;
  });
}

test('records audio, stops it, and reports duration and mime type', async () => {
  const clock = { value: 1000 };
  const { voiceRecorder, recorder, track } = setup(clock);

  await voiceRecorder.start();
  assert.equal(voiceRecorder.isRecording, true);
  clock.value += 1500;
  recorder.emit(new Blob(['voice-bytes']));

  const recording = await voiceRecorder.stop();

  assert.equal(recording.durationMs, 1500);
  assert.equal(recording.mimeType, 'audio/webm;codecs=opus');
  assert.equal(recording.blob.size, 'voice-bytes'.length);
  assert.equal(track.stopped, true);
  assert.equal(voiceRecorder.isRecording, false);
});

test('reports denied microphone permission', async () => {
  const voiceRecorder = new VoiceRecorder({
    getUserMedia: async () => {
      throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    },
    createMediaRecorder: () => new FakeMediaRecorder(),
  });

  await expectCode(voiceRecorder.start(), 'permission_denied');
});

test('reports a missing microphone', async () => {
  const voiceRecorder = new VoiceRecorder({
    getUserMedia: async () => {
      throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
    },
    createMediaRecorder: () => new FakeMediaRecorder(),
  });

  await expectCode(voiceRecorder.start(), 'microphone_unavailable');
});

test('reports unsupported browsers without breaking typed input', async () => {
  const voiceRecorder = new VoiceRecorder();

  assert.equal(voiceRecorder.isSupported, false);
  await expectCode(voiceRecorder.start(), 'unsupported_browser');
});

test('cancel discards audio and stops the microphone track', async () => {
  const clock = { value: 0 };
  const { voiceRecorder, recorder, track } = setup(clock);

  await voiceRecorder.start();
  recorder.emit(new Blob(['discarded-audio']));
  voiceRecorder.cancel();

  assert.equal(track.stopped, true);
  assert.equal(voiceRecorder.isRecording, false);
  await expectCode(voiceRecorder.stop(), 'recorder_failure');
});

test('rejects a recording that captured no audio', async () => {
  const clock = { value: 0 };
  const { voiceRecorder } = setup(clock);

  await voiceRecorder.start();

  await expectCode(voiceRecorder.stop(), 'empty_recording');
});
