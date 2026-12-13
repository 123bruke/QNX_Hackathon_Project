import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VoiceFeedbackClient,
  VoiceFeedbackController,
  parseSynthesizedSpeech,
} from './voiceFeedback';

class FakeAudio {
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  currentTime = 0;
  paused = false;

  play(): Promise<void> {
    this.paused = false;
    queueMicrotask(() => this.onended?.());
    return Promise.resolve();
  }

  pause(): void {
    this.paused = true;
  }
}

test('parses a typed synthesized response', () => {
  const speech = parseSynthesizedSpeech({
    text: 'Instruction received.',
    language: 'en',
    voice: 'alloy',
    provider: 'openai_compatible',
    model: 'tts-1',
    audioFormat: 'mp3',
    contentType: 'audio/mpeg',
    audioBase64: 'ZmFrZQ==',
  });
  assert.equal(speech.language, 'en');
  assert.equal(speech.audioBase64, 'ZmFrZQ==');
});

test('playback can be muted, replayed, and stopped', async () => {
  const played: FakeAudio[] = [];
  const textUpdates: Array<string | null> = [];
  const client = new VoiceFeedbackClient({
    apiBaseUrl: 'http://localhost:8000',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          text: 'Instruction received.',
          language: 'en',
          voice: 'alloy',
          provider: 'openai_compatible',
          model: 'tts-1',
          audioFormat: 'mp3',
          contentType: 'audio/mpeg',
          audioBase64: 'ZmFrZQ==',
        }),
        { status: 200 },
      ),
    audioFactory: (url) => {
      const audio = new FakeAudio() as unknown as HTMLAudioElement;
      played.push(audio as unknown as FakeAudio);
      void url;
      return audio;
    },
  });
  const controller = new VoiceFeedbackController(client, (text) =>
    textUpdates.push(text),
  );

  controller.setMuted(true);
  controller.enqueue({ text: 'Instruction received.', language: 'en' });
  assert.equal(played.length, 0);
  assert.equal(controller.isMuted(), true);

  controller.setMuted(false);
  controller.enqueue({ text: 'Instruction received.', language: 'en' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(played.length, 1);
  assert.equal(textUpdates.includes('Instruction received.'), true);

  controller.replay();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(played.length, 2);
  controller.stop();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(played.at(-1)?.paused, true);
});

test('falls back to text and reports provider failure', async () => {
  const textUpdates: Array<string | null> = [];
  const client = new VoiceFeedbackClient({
    apiBaseUrl: 'http://localhost:8000',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          detail: { code: 'tts_unavailable', message: 'TTS unavailable' },
        }),
        { status: 503 },
      ),
  });
  const controller = new VoiceFeedbackController(client, (text) =>
    textUpdates.push(text),
  );

  controller.enqueue({ text: 'Task failed.', language: 'en' });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(textUpdates.at(-1)?.startsWith('Task failed.'), true);
});
