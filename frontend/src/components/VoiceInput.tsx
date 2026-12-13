import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioRecordingError,
  VoiceRecorder,
} from '../services/audioRecording';
import {
  SpeechTranscriptionClient,
  SpeechTranscriptionError,
} from '../services/speechTranscription';
import type { SpeechTranscription } from '../services/speechTranscription';

interface VoiceInputProps {
  apiBaseUrl: string;
  onTranscript: (
    transcript: string,
    meta: { modality: 'voice'; language: string | null },
  ) => void;
}

type VoiceStatus =
  | 'idle'
  | 'requesting'
  | 'recording'
  | 'transcribing'
  | 'review'
  | 'error';

const MAX_RECORDING_MS = 60_000;

const STATUS_LABELS: Record<VoiceStatus, string> = {
  idle: 'READY',
  requesting: 'REQUESTING MIC',
  recording: 'RECORDING',
  transcribing: 'TRANSCRIBING',
  review: 'REVIEW',
  error: 'ERROR',
};

function describeVoiceError(error: unknown): string {
  if (error instanceof AudioRecordingError) {
    switch (error.code) {
      case 'permission_denied':
        return 'Microphone permission was denied. Allow microphone access and try again.';
      case 'microphone_unavailable':
        return 'No microphone was found on this device.';
      case 'unsupported_browser':
        return 'Voice input is not supported by this browser. Typed tasks still work.';
      case 'empty_recording':
        return 'No audio was captured. Try recording again.';
      case 'cancelled':
        return 'Recording was cancelled.';
      default:
        return 'The microphone could not record audio.';
    }
  }
  if (error instanceof SpeechTranscriptionError) {
    switch (error.code) {
      case 'timeout':
      case 'stt_timeout':
        return 'Speech recognition timed out. You can retry.';
      case 'network_error':
        return 'Could not reach the speech service. You can retry.';
      case 'stt_unavailable':
        return 'Speech recognition is not configured on the server. Typed tasks still work.';
      case 'unsupported_audio_type':
        return 'This audio format is not supported.';
      case 'empty_audio':
        return 'The recording contained no audio.';
      case 'audio_too_large':
        return 'The recording is too large.';
      case 'recording_too_short':
        return 'The recording is too short.';
      case 'recording_too_long':
        return 'The recording is too long.';
      case 'invalid_response':
      case 'invalid_stt_response':
        return 'Speech recognition returned an unreadable result. You can retry.';
      default:
        return 'Speech recognition failed. You can retry.';
    }
  }
  return error instanceof Error ? error.message : 'Voice input failed unexpectedly.';
}

function formatMetadata(metadata: SpeechTranscription): string {
  const language = metadata.language ?? 'language unknown';
  const confidence =
    metadata.confidence === null ? 'confidence n/a' : `${Math.round(metadata.confidence * 100)}%`;
  const timestamp = new Date(metadata.timestamp).toLocaleTimeString();
  return `${language} · ${confidence} · ${metadata.provider}/${metadata.model} · ${metadata.processingDurationMs} ms · ${timestamp}`;
}

export function VoiceInput({ apiBaseUrl, onTranscript }: VoiceInputProps) {
  const client = useMemo(
    () =>
      new SpeechTranscriptionClient({
        apiBaseUrl,
        limits: { maxDurationMs: MAX_RECORDING_MS },
      }),
    [apiBaseUrl],
  );
  const [supported] = useState(() => VoiceRecorder.isSupported());
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorRetryable, setErrorRetryable] = useState(false);
  const [metadata, setMetadata] = useState<SpeechTranscription | null>(null);
  const [transcript, setTranscript] = useState('');
  const [pendingAudio, setPendingAudio] = useState<{
    blob: Blob;
    durationMs: number;
  } | null>(null);

  const recorderRef = useRef<VoiceRecorder | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const aliveRef = useRef(true);
  const finishRef = useRef<() => void>(() => {});

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      aliveRef.current = false;
      stopTimer();
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, [stopTimer]);

  const applyResult = useCallback((result: SpeechTranscription) => {
    setMetadata(result);
    setTranscript(result.transcript);
    setError(null);
    setErrorRetryable(false);
    setPendingAudio(null);
    setStatus('review');
  }, []);

  const transcribeAudio = useCallback(
    async (audio: { blob: Blob; durationMs: number }) => {
      setStatus('transcribing');
      setError(null);
      try {
        const result = await client.transcribe(audio.blob, audio.durationMs);
        if (!aliveRef.current) return;
        applyResult(result);
      } catch (transcriptionError) {
        if (!aliveRef.current) return;
        const retryable =
          transcriptionError instanceof SpeechTranscriptionError &&
          transcriptionError.retryable;
        setError(describeVoiceError(transcriptionError));
        setErrorRetryable(retryable);
        setPendingAudio(retryable ? audio : null);
        setStatus('error');
      }
    },
    [applyResult, client],
  );

  const finishRecording = useCallback(async () => {
    const recorder = recorderRef.current;
    stopTimer();
    if (recorder === null) return;
    recorderRef.current = null;
    setStatus('transcribing');
    try {
      const recording = await recorder.stop();
      if (!aliveRef.current) return;
      await transcribeAudio({
        blob: recording.blob,
        durationMs: recording.durationMs,
      });
    } catch (recordingError) {
      if (!aliveRef.current) return;
      setError(describeVoiceError(recordingError));
      setErrorRetryable(false);
      setPendingAudio(null);
      setStatus('error');
    }
  }, [stopTimer, transcribeAudio]);

  finishRef.current = () => {
    void finishRecording();
  };

  const beginRecording = useCallback(async () => {
    if (!supported || status === 'requesting' || status === 'transcribing') return;
    if (status === 'recording') return;
    setError(null);
    setErrorRetryable(false);
    setMetadata(null);
    setTranscript('');
    setPendingAudio(null);
    const recorder = new VoiceRecorder();
    recorderRef.current = recorder;
    setStatus('requesting');
    try {
      await recorder.start();
    } catch (recordingError) {
      if (!aliveRef.current) return;
      recorderRef.current = null;
      setError(describeVoiceError(recordingError));
      setErrorRetryable(false);
      setStatus('error');
      return;
    }
    if (!aliveRef.current) {
      recorder.cancel();
      return;
    }
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    setStatus('recording');
    stopTimer();
    timerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAtRef.current;
      setElapsedMs(elapsed);
      if (elapsed >= MAX_RECORDING_MS) {
        finishRef.current();
      }
    }, 200);
  }, [status, stopTimer, supported]);

  const cancelRecording = useCallback(() => {
    stopTimer();
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setStatus('idle');
    setElapsedMs(0);
    setError(null);
    setErrorRetryable(false);
    setMetadata(null);
    setTranscript('');
    setPendingAudio(null);
  }, [stopTimer]);

  const retryTranscription = useCallback(() => {
    if (pendingAudio !== null) {
      void transcribeAudio(pendingAudio);
    }
  }, [pendingAudio, transcribeAudio]);

  const useTranscript = () => {
    if (transcript.trim()) {
      onTranscript(transcript, {
        modality: 'voice',
        language:
          metadata?.normalization?.detectedLanguage ?? metadata?.language ?? null,
      });
    }
  };

  const isRecordingPhase = status === 'requesting' || status === 'recording';

  return (
    <div className="space-y-2 rounded border border-slate-700 bg-black/20 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] tracking-wider text-slate-300">
          VOICE TASK
        </span>
        <span className="font-mono text-[10px] text-slate-400">
          {STATUS_LABELS[status]}
          {status === 'recording' && ` ${(elapsedMs / 1000).toFixed(1)}s`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isRecordingPhase ? (
          <>
            <button
              type="button"
              onClick={() => void finishRecording()}
              disabled={status === 'requesting'}
              className="rounded border border-rose-500/60 px-3 py-1 font-mono text-[10px] text-rose-200 disabled:opacity-50"
            >
              STOP
            </button>
            <button
              type="button"
              onClick={cancelRecording}
              className="rounded border border-slate-500/60 px-3 py-1 font-mono text-[10px] text-slate-200"
            >
              CANCEL
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void beginRecording()}
            disabled={!supported || status === 'transcribing'}
            aria-label="Start voice recording"
            title={
              supported
                ? 'Record a task instruction'
                : 'Voice input is not supported by this browser'
            }
            className="rounded border border-cyan-500/60 bg-cyan-950/40 px-3 py-1 font-mono text-[10px] text-cyan-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            RECORD
          </button>
        )}
        {status === 'review' && (
          <button
            type="button"
            onClick={useTranscript}
            disabled={!transcript.trim()}
            className="rounded border border-emerald-500/60 px-3 py-1 font-mono text-[10px] text-emerald-200 disabled:opacity-50"
          >
            USE TRANSCRIPT
          </button>
        )}
      </div>

      {!supported && (
        <p role="status" className="text-[10px] text-slate-400">
          Voice input is unavailable in this browser. Typed tasks still work.
        </p>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-[10px] text-rose-300">
          <span className="flex-1">{error}</span>
          {errorRetryable && (
            <button
              type="button"
              onClick={retryTranscription}
              disabled={pendingAudio === null}
              className="rounded border border-amber-500/60 px-2 py-0.5 font-mono text-[10px] text-amber-200 disabled:opacity-50"
            >
              RETRY
            </button>
          )}
        </div>
      )}

      {metadata !== null && status === 'review' && (
        <div className="space-y-1">
          <textarea
            dir="auto"
            aria-label="Transcript review"
            value={transcript}
            onChange={(event) => setTranscript(event.target.value)}
            rows={3}
            className="w-full resize-y rounded border border-slate-600 bg-[#191c22] p-2 text-sm text-white outline-none focus:border-cyan-400"
          />
          <p className="break-words text-[10px] text-slate-400">
            {formatMetadata(metadata)}
          </p>
          {metadata.normalization && (
            <div className="space-y-1 rounded border border-slate-700 bg-black/30 p-2 text-[10px]">
              <p dir="auto" className="break-words text-slate-200">
                ENGLISH · {metadata.normalization.canonicalEnglish ?? '(none)'}
              </p>
              <p className="break-words text-slate-400">
                {metadata.normalization.detectedLanguage ?? 'language unknown'} ·{' '}
                {metadata.normalization.translationProvider ?? 'no provider'} ·{' '}
                {metadata.normalization.reviewStatus.replaceAll('_', ' ')}
              </p>
              {metadata.normalization.requiresConfirmation && (
                <p className="text-amber-300">
                  Confirm the English normalization in the task panel before it is
                  interpreted.
                </p>
              )}
            </div>
          )}
          <p className="text-[10px] text-slate-400">
            Review or edit the transcript, then use it in the task form. Nothing is
            sent to the task interpreter until you submit the form.
          </p>
        </div>
      )}
    </div>
  );
}
