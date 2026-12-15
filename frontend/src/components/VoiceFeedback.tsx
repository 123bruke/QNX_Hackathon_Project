import { useEffect, useMemo, useState } from 'react';
import {
  VoiceFeedbackClient,
  VoiceFeedbackController,
} from '../services/voiceFeedback';
import type {
  SupportedTtsLanguage,
  VoiceFeedbackMessage,
} from '../services/voiceFeedback';

interface VoiceFeedbackProps {
  apiBaseUrl: string;
  robotId: string;
  message: VoiceFeedbackMessage | null;
  interruptKey?: string;
}

export function VoiceFeedback({
  apiBaseUrl,
  robotId,
  message,
  interruptKey,
}: VoiceFeedbackProps) {
  const client = useMemo(
    () =>
      new VoiceFeedbackClient({
        apiBaseUrl,
        robotId,
      }),
    [apiBaseUrl, robotId],
  );
  const [text, setText] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [controller] = useState(
    () => new VoiceFeedbackController(client, setText),
  );
  const [lastKey, setLastKey] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    const key = `${interruptKey ?? ''}:${message.language ?? 'en'}:${message.text}`;
    if (key === lastKey) return;
    setLastKey(key);
    controller.interrupt(message);
  }, [controller, interruptKey, lastKey, message]);

  useEffect(() => {
    controller.setMuted(muted);
  }, [controller, muted]);

  useEffect(() => {
    return () => controller.stop();
  }, [controller]);

  const languageLabels: Record<SupportedTtsLanguage, string> = {
    en: 'English',
    am: 'Amharic',
    om: 'Afaan Oromo',
    fr: 'French',
    ar: 'Arabic',
  };

  return (
    <div
      aria-live="polite"
      className="mt-1 flex flex-wrap items-center gap-2"
    >
      {text && (
        <p dir="auto" className="max-w-[19rem] text-[10px] text-slate-700">
          <span className="mr-1 font-mono text-slate-500">
            {languageLabels[message?.language ?? 'en']}:
          </span>
          {text}
        </p>
      )}
      <div className="flex gap-1">
        <button
          type="button"
          onClick={() => setMuted((value) => !value)}
          className="rounded-lg bg-black px-2 py-1 font-mono text-[9px] text-white"
        >
          {muted ? 'UNMUTE' : 'MUTE'}
        </button>
        <button
          type="button"
          onClick={() => controller.replay()}
          disabled={!message || muted}
          className="rounded-lg bg-black px-2 py-1 font-mono text-[9px] text-white disabled:opacity-40"
        >
          REPLAY
        </button>
        <button
          type="button"
          onClick={() => controller.stop()}
          className="rounded-lg bg-black px-2 py-1 font-mono text-[9px] text-white"
        >
          STOP
        </button>
      </div>
    </div>
  );
}
