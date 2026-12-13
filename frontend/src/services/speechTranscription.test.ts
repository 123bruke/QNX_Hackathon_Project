import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SpeechTranscriptionClient,
  SpeechTranscriptionError,
} from './speechTranscription';

const responseBody = {
  transcript: '  ضع الصندوق الأحمر في الحاوية الزرقاء  ',
  language: 'ar',
  confidence: 0.87,
  provider: 'fake',
  model: 'fake-stt-1',
  processingDurationMs: 123,
  timestamp: new Date().toISOString(),
};

function audioBlob(bytes = 'audio-bytes', type = 'audio/webm;codecs=opus'): Blob {
  return new Blob([bytes], { type });
}

function makeClient(
  fetchImpl: typeof fetch,
  overrides: Partial<ConstructorParameters<typeof SpeechTranscriptionClient>[0]> = {},
) {
  return new SpeechTranscriptionClient({
    apiBaseUrl: 'http://127.0.0.1:8000/',
    fetchImpl,
    sleep: async () => {},
    retryDelayMs: 0,
    ...overrides,
  });
}

async function expectCode(
  promise: Promise<unknown>,
  code: string,
): Promise<SpeechTranscriptionError> {
  let captured: SpeechTranscriptionError | null = null;
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof SpeechTranscriptionError);
    assert.equal(error.code, code);
    captured = error;
    return true;
  });
  assert.ok(captured);
  return captured;
}

test('uploads multipart audio and preserves the exact transcript', async () => {
  let url = '';
  const captured: { body?: FormData } = {};
  const client = makeClient(async (input, init) => {
    url = String(input);
    const form = init?.body;
    assert.ok(form instanceof FormData);
    captured.body = form;
    return new Response(JSON.stringify(responseBody), { status: 200 });
  });

  const result = await client.transcribe(audioBlob(), 1500);

  assert.equal(url, 'http://127.0.0.1:8000/api/v1/speech/transcriptions');
  assert.ok(captured.body);
  assert.equal(captured.body.get('durationMs'), '1500');
  const file = captured.body.get('audio');
  assert.ok(file instanceof Blob);
  assert.equal(file.size, 'audio-bytes'.length);
  assert.equal(result.transcript, responseBody.transcript);
  assert.equal(result.language, 'ar');
  assert.equal(result.confidence, 0.87);
  assert.equal(result.provider, 'fake');
  assert.equal(result.model, 'fake-stt-1');
  assert.equal(result.processingDurationMs, 123);
  assert.equal(result.timestamp, responseBody.timestamp);
  assert.equal(result.normalization, null);
});

test('parses normalization metadata while preserving the exact transcript', async () => {
  const normalization = {
    originalText: responseBody.transcript,
    inputModality: 'voice',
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
  const client = makeClient(
    async () =>
      new Response(JSON.stringify({ ...responseBody, normalization }), {
        status: 200,
      }),
  );

  const result = await client.transcribe(audioBlob(), 1500);

  assert.equal(result.transcript, responseBody.transcript);
  assert.equal(result.normalization?.originalText, responseBody.transcript);
  assert.equal(result.normalization?.inputModality, 'voice');
  assert.equal(result.normalization?.detectedLanguage, 'ar');
  assert.equal(
    result.normalization?.canonicalEnglish,
    normalization.canonicalEnglish,
  );
});

test('rejects empty audio before calling the network', async () => {
  let calls = 0;
  const client = makeClient(async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  });

  await expectCode(client.transcribe(audioBlob(''), 1500), 'empty_audio');
  assert.equal(calls, 0);
});

test('rejects unsupported audio formats', async () => {
  let calls = 0;
  const client = makeClient(async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  });

  await expectCode(
    client.transcribe(audioBlob('text', 'text/plain'), 1500),
    'unsupported_audio_type',
  );
  assert.equal(calls, 0);
});

test('rejects oversized, too short, and too long recordings', async () => {
  const client = makeClient(
    async () => new Response('{}', { status: 200 }),
    { limits: { maxAudioBytes: 2, minDurationMs: 250, maxDurationMs: 60_000 } },
  );

  await expectCode(client.transcribe(audioBlob('large'), 1500), 'audio_too_large');
  await expectCode(client.transcribe(audioBlob('a'), 100), 'recording_too_short');
  await expectCode(client.transcribe(audioBlob('a'), 90_000), 'recording_too_long');
});

test('retries network failures and eventually throws a retryable error', async () => {
  let calls = 0;
  const client = makeClient(
    async () => {
      calls += 1;
      throw new TypeError('network down');
    },
    { maxRetries: 2 },
  );

  const error = await expectCode(
    client.transcribe(audioBlob(), 1500),
    'network_error',
  );
  assert.equal(error.retryable, true);
  assert.equal(calls, 3);
});

test('maps an aborted request to a timeout', async () => {
  const client = makeClient(
    async () => {
      throw new DOMException('aborted', 'AbortError');
    },
    { maxRetries: 0 },
  );

  const error = await expectCode(client.transcribe(audioBlob(), 1500), 'timeout');
  assert.equal(error.retryable, true);
});

test('retries service unavailability from the backend', async () => {
  let calls = 0;
  const client = makeClient(
    async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          detail: { code: 'stt_unavailable', message: 'not configured' },
        }),
        { status: 503 },
      );
    },
    { maxRetries: 1 },
  );

  const error = await expectCode(
    client.transcribe(audioBlob(), 1500),
    'stt_unavailable',
  );
  assert.equal(error.retryable, true);
  assert.equal(calls, 2);
});

test('does not retry client-side validation failures from the backend', async () => {
  let calls = 0;
  const client = makeClient(async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        detail: { code: 'unsupported_audio_type', message: 'bad format' },
      }),
      { status: 415 },
    );
  });

  const error = await expectCode(
    client.transcribe(audioBlob(), 1500),
    'unsupported_audio_type',
  );
  assert.equal(error.retryable, false);
  assert.equal(calls, 1);
});

test('rejects malformed backend responses', async () => {
  const client = makeClient(
    async () =>
      new Response(JSON.stringify({ transcript: 42 }), { status: 200 }),
    { maxRetries: 0 },
  );

  await expectCode(client.transcribe(audioBlob(), 1500), 'invalid_response');
});
