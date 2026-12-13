import { DEFAULT_ROBOT_ID } from '../contracts/robotState';

export type SupportedTtsLanguage = 'en' | 'am' | 'om' | 'fr' | 'ar';

export interface VoiceFeedbackMessage {
  text: string;
  language?: SupportedTtsLanguage;
  voice?: string;
  speakingRate?: number;
  audioFormat?: 'mp3' | 'wav' | 'opus' | 'aac' | 'flac';
}

export interface SynthesizedSpeech {
  text: string;
  language: SupportedTtsLanguage;
  voice: string;
  provider: string;
  model: string;
  audioFormat: string;
  contentType: string;
  audioBase64: string;
}

export interface VoiceFeedbackClientOptions {
  apiBaseUrl: string;
  robotId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  audioFactory?: (url: string) => HTMLAudioElement;
}

export class VoiceFeedbackError extends Error {}

export function parseSynthesizedSpeech(value: unknown): SynthesizedSpeech {
  if (typeof value !== 'object' || value === null) {
    throw new VoiceFeedbackError('TTS service returned an invalid response');
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.text !== 'string' ||
    !['en', 'am', 'om', 'fr', 'ar'].includes(String(record.language)) ||
    typeof record.voice !== 'string' ||
    typeof record.provider !== 'string' ||
    typeof record.model !== 'string' ||
    typeof record.audioFormat !== 'string' ||
    typeof record.contentType !== 'string' ||
    typeof record.audioBase64 !== 'string'
  ) {
    throw new VoiceFeedbackError('TTS service returned an invalid response');
  }
  return record as unknown as SynthesizedSpeech;
}

export class VoiceFeedbackController {
  readonly client: VoiceFeedbackClient;
  private muted = false;
  private currentAudio: HTMLAudioElement | null = null;
  private queue: VoiceFeedbackMessage[] = [];
  private playing = false;
  private lastMessage: VoiceFeedbackMessage | null = null;
  private onTextChange: (text: string | null) => void;

  constructor(
    client: VoiceFeedbackClient,
    onTextChange: (text: string | null) => void = () => undefined,
  ) {
    this.client = client;
    this.onTextChange = onTextChange;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  isMuted(): boolean {
    return this.muted;
  }

  enqueue(message: VoiceFeedbackMessage): void {
    this.lastMessage = message;
    this.onTextChange(message.text);
    if (this.muted) return;
    this.queue.push(message);
    void this.drain();
  }

  interrupt(message: VoiceFeedbackMessage): void {
    this.stop(false);
    this.enqueue(message);
  }

  replay(): void {
    if (this.lastMessage) this.interrupt(this.lastMessage);
  }

  stop(clearText = true): void {
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.currentTime = 0;
      this.currentAudio = null;
    }
    this.queue = [];
    this.playing = false;
    if (clearText) this.onTextChange(null);
  }

  private async drain(): Promise<void> {
    if (this.playing || this.muted) return;
    this.playing = true;
    while (this.queue.length > 0 && !this.muted) {
      const message = this.queue.shift();
      if (!message) break;
      try {
        const speech = await this.client.synthesize(message);
        if (this.muted) break;
        await this.client.play(
          speech,
          (audio) => {
            this.currentAudio = audio;
          },
        );
      } catch (error) {
        this.onTextChange(
          `${message.text}${
            error instanceof VoiceFeedbackError
              ? ` (${error.message})`
              : ' (Voice unavailable)'
          }`,
        );
      } finally {
        if (this.currentAudio) this.currentAudio = null;
      }
    }
    this.playing = false;
  }
}

export class VoiceFeedbackClient {
  private readonly apiBaseUrl: string;
  private readonly robotId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly audioFactory: (url: string) => HTMLAudioElement;

  constructor(options: VoiceFeedbackClientOptions) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.robotId = options.robotId?.trim() || DEFAULT_ROBOT_ID;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.audioFactory =
      options.audioFactory ??
      ((url) => new Audio(url));
  }

  async synthesize(message: VoiceFeedbackMessage): Promise<SynthesizedSpeech> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(
        `${this.apiBaseUrl}/api/v1/speech/synthesis`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: message.text,
            language: message.language ?? 'en',
            voice: message.voice ?? null,
            speakingRate: message.speakingRate ?? null,
            audioFormat: message.audioFormat ?? null,
          }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        let detail = '';
        try {
          const payload = (await response.json()) as {
            detail?: unknown;
          };
          const value = payload.detail;
          if (typeof value === 'string') detail = value;
          if (typeof value === 'object' && value !== null) {
            const record = value as { message?: unknown };
            if (typeof record.message === 'string') detail = record.message;
          }
        } catch {
          detail = '';
        }
        throw new VoiceFeedbackError(
          detail || `TTS service returned HTTP ${response.status}`,
        );
      }
      return parseSynthesizedSpeech(await response.json());
    } catch (error) {
      if (error instanceof VoiceFeedbackError) throw error;
      if (
        error instanceof DOMException &&
        error.name === 'AbortError'
      ) {
        throw new VoiceFeedbackError('Text-to-speech timed out');
      }
      throw new VoiceFeedbackError('Text-to-speech provider could not be reached');
    } finally {
      clearTimeout(timer);
    }
  }

  play(
    speech: SynthesizedSpeech,
    setCurrent: (audio: HTMLAudioElement) => void,
  ): Promise<void> {
    const url =
      `data:${speech.contentType};base64,${speech.audioBase64}`;
    const audio = this.audioFactory(url);
    setCurrent(audio);
    return new Promise((resolve, reject) => {
      audio.onended = () => resolve();
      audio.onerror = () => reject(new VoiceFeedbackError('Audio playback failed'));
      void audio.play().catch((error) => {
        reject(
          error instanceof Error
            ? new VoiceFeedbackError(error.message)
            : new VoiceFeedbackError('Audio playback failed'),
        );
      });
    });
  }
}
