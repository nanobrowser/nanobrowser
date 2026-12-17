// Voice input through a transcription model: OpenAI, Gemini, Deepgram, AssemblyAI, ElevenLabs, Groq, Mistral, or an
// OpenAI-compatible server, called with the user's key (optional for a local server). The panel records a short clip
// and sends it here; the text goes into the message box for the user to check and send. Knows nothing about browsers:
// the audio arrives as bytes.
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { NoTranscriptGeneratedError, transcribe } from 'ai';
import { openAICompatibleBaseUrl } from './providers';
import type { ProviderKind } from './providers';

export interface VoiceModel {
  id: string;
  label: string;
}

/** The voice models offered for each provider kind; an OpenAI-compatible server's models come from its `/models`. */
export const VOICE_MODELS: Partial<Record<ProviderKind, VoiceModel[]>> = {
  openai: [{ id: 'gpt-transcribe', label: 'GPT Transcribe' }],
  gemini: [{ id: 'gemini-3.5-transcribe', label: 'Gemini 3.5 Transcribe' }],
  groq: [
    { id: 'whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo' },
    { id: 'whisper-large-v3', label: 'Whisper Large v3' },
  ],
  mistral: [{ id: 'voxtral-mini-latest', label: 'Voxtral Mini' }],
  deepgram: [
    { id: 'nova-3', label: 'Nova 3' },
    { id: 'nova-2', label: 'Nova 2' },
  ],
  assemblyai: [{ id: 'universal', label: 'Universal' }],
  elevenlabs: [{ id: 'scribe_v1', label: 'Scribe' }],
};

/** Kinds whose voice models are a fixed list rather than fetched from `/models`. */
const FIXED_VOICE_KINDS = new Set<ProviderKind>([
  'openai',
  'gemini',
  'groq',
  'mistral',
  'deepgram',
  'assemblyai',
  'elevenlabs',
]);

export function voiceModelsFor(kind: ProviderKind): VoiceModel[] {
  return VOICE_MODELS[kind] ?? [];
}

const VOICE_MODEL_NAME = /(?:^|[-_./:])(?:transcribe|transcription|stt|whisper)(?=$|[-_./:\d])/i;

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.map(String) : undefined;
}

/** Whether one `/models` entry is a speech-to-text model, not a chat model. */
export function isVoiceModelEntry(entry: Record<string, unknown>): boolean {
  const id = typeof entry.id === 'string' ? entry.id : '';
  if (!id) return false;
  if (VOICE_MODEL_NAME.test(id)) return true;
  const type = typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
  if (type === 'stt' || type === 'transcription') return true;
  const architecture =
    entry.architecture && typeof entry.architecture === 'object'
      ? (entry.architecture as Record<string, unknown>)
      : undefined;
  const modalities = stringList(entry.input_modalities) ?? stringList(architecture?.input_modalities);
  return !!modalities?.length && modalities.every(modality => modality.toLowerCase() === 'audio');
}

function voiceModelLabel(id: string, entry: Record<string, unknown>): string {
  const name = typeof entry.display_name === 'string' ? entry.display_name.trim() : '';
  return name || id;
}

/**
 * The voice models a provider offers. Kinds with built-in lists return them; an OpenAI-compatible provider is asked
 * for its `/models` and its speech-to-text entries are kept. Throws with the server's status on failure.
 */
export async function listProviderVoiceModels(
  spec: { kind: ProviderKind; apiKey?: string; baseUrl?: string; headers?: Record<string, string> },
  fetchFn: typeof fetch = fetch,
): Promise<VoiceModel[]> {
  const kind = spec.kind;
  if (FIXED_VOICE_KINDS.has(kind)) return voiceModelsFor(kind);
  if (kind !== 'openai-compatible') return [];
  const base = openAICompatibleBaseUrl(kind, spec.baseUrl);
  if (!base) return [];
  const apiKey = spec.apiKey?.trim();
  const headers = { ...(spec.headers ?? {}), ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) };
  const response = await fetchFn(`${base}/models`, Object.keys(headers).length ? { headers } : {});
  if (!response.ok)
    throw Object.assign(new Error(`${response.status} ${response.statusText}`.trim()), { status: response.status });
  const body = (await response.json()) as { data?: unknown };
  const entries = Array.isArray(body.data) ? (body.data as Array<Record<string, unknown>>) : [];
  const seen = new Set<string>();
  const models: VoiceModel[] = [];
  for (const entry of entries) {
    if (!isVoiceModelEntry(entry)) continue;
    const id = String(entry.id);
    if (seen.has(id)) continue;
    seen.add(id);
    models.push({ id, label: voiceModelLabel(id, entry) });
  }
  return models.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export interface TranscriptionSpec {
  kind: ProviderKind;
  modelName: string;
  apiKey: string;
  baseUrl?: string;
  headers?: Record<string, string>;
}

export interface TranscribeOptions {
  /** The language spoken, as a BCP 47 tag (`zh-TW`); none to let the model detect it. */
  language?: string;
  abortSignal?: AbortSignal;
  /** Custom fetch, used by tests to inspect requests. */
  fetch?: typeof fetch;
  /** How long to wait between AssemblyAI job polls, in ms. */
  pollMs?: number;
}

/**
 * A hint in the script wanted: OpenAI's language parameter is ISO 639-1, so `zh` alone does not say Simplified or
 * Traditional, and a short prompt in that script steers the output.
 */
const SCRIPT_PROMPTS: Record<string, string> = {
  'zh-CN': '以下是普通话的句子，用简体中文书写。',
  'zh-TW': '以下是普通話的句子，用繁體中文書寫。',
};

/**
 * The codes Gemini Transcribe lists for the languages of the settings menu. A language it does not list (Traditional
 * Mandarin, Spain's Spanish) is sent with no code, so Gemini detects it.
 */
const GEMINI_CODES: Record<string, string> = {
  'en-US': 'en-US',
  'en-GB': 'en-GB',
  'zh-CN': 'cmn-Hans-CN',
  'ja-JP': 'ja-JP',
  'ko-KR': 'ko-KR',
  'fr-FR': 'fr-FR',
  'de-DE': 'de-DE',
  'it-IT': 'it-IT',
  'pt-BR': 'pt-BR',
};

/**
 * The provider options for a recording. OpenAI's are always set: for a model the SDK does not know, it would otherwise
 * ask for `verbose_json` with segment timestamps, which only `whisper-1` supports.
 */
export function languageOptions(kind: ProviderKind, language?: string): Record<string, Record<string, unknown>> {
  if (kind === 'gemini') {
    const code = language ? GEMINI_CODES[language] : undefined;
    return code ? { google: { languageCodes: [code] } } : {};
  }
  const prompt = language ? SCRIPT_PROMPTS[language] : undefined;
  return {
    openai: {
      responseFormat: 'json',
      timestampGranularities: [],
      ...(language ? { language: language.split('-')[0].toLowerCase() } : {}),
      ...(prompt ? { prompt } : {}),
    },
  };
}

/** A short language code for APIs that take a plain ISO code. */

async function failure(response: Response): Promise<Error> {
  const text = (await response.text().catch(() => '')).trim();
  let message = text;
  try {
    const parsed = JSON.parse(text) as {
      err_msg?: string;
      err?: { message?: string };
      error?: { message?: string } | string;
      message?: string;
      detail?: string;
    };
    message =
      parsed.err_msg ||
      (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ||
      parsed.message ||
      parsed.err?.message ||
      parsed.detail ||
      text;
  } catch {
    // Not JSON: keep the plain text.
  }
  return new Error(`${response.status} ${response.statusText}${message ? `: ${message}` : ''}`.trim());
}

/** Deepgram pre-recorded audio: POST /v1/listen with raw audio and `Authorization: Token`. */
async function transcribeDeepgram(
  spec: TranscriptionSpec,
  audio: Uint8Array,
  options: TranscribeOptions,
): Promise<string> {
  const params = new URLSearchParams({ model: spec.modelName, smart_format: 'true' });
  if (options.language) params.set('language', options.language);
  const root = spec.baseUrl?.trim().replace(/\/+$/, '') || 'https://api.deepgram.com';
  const response = await (options.fetch ?? fetch)(`${root}/v1/listen?${params}`, {
    method: 'POST',
    headers: { Authorization: `Token ${spec.apiKey.trim()}`, 'Content-Type': 'audio/wav' },
    body: audio as BodyInit,
    signal: options.abortSignal,
  });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as {
    results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
  };
  return (body.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '').trim();
}

/** AssemblyAI: upload the audio, create a transcript job and poll until it finishes. */
async function transcribeAssemblyAI(
  spec: TranscriptionSpec,
  audio: Uint8Array,
  options: TranscribeOptions,
): Promise<string> {
  const send = options.fetch ?? fetch;
  const headers = { Authorization: spec.apiKey.trim(), 'Content-Type': 'application/octet-stream' };
  const root = spec.baseUrl?.trim().replace(/\/+$/, '') || 'https://api.assemblyai.com';
  const uploaded = await send(`${root}/v2/upload`, {
    method: 'POST',
    headers,
    body: audio as BodyInit,
    signal: options.abortSignal,
  });
  if (!uploaded.ok) throw await failure(uploaded);
  const { upload_url: audioUrl } = (await uploaded.json()) as { upload_url?: string };
  if (!audioUrl) throw new Error('AssemblyAI did not return an upload URL.');
  const jsonHeaders = { Authorization: spec.apiKey.trim(), 'Content-Type': 'application/json' };
  const created = await send(`${root}/v2/transcript`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({
      audio_url: audioUrl,
      speech_model: spec.modelName,
      ...(options.language ? { language_code: options.language } : {}),
    }),
    signal: options.abortSignal,
  });
  if (!created.ok) throw await failure(created);
  const { id } = (await created.json()) as { id?: string };
  if (!id) throw new Error('AssemblyAI did not return a transcript id.');
  const wait = options.pollMs ?? 1_000;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    const polled = await send(`${root}/v2/transcript/${id}`, {
      headers: { Authorization: spec.apiKey.trim() },
      signal: options.abortSignal,
    });
    if (!polled.ok) throw await failure(polled);
    const body = (await polled.json()) as { status?: string; text?: string; error?: string };
    if (body.status === 'completed') return (body.text ?? '').trim();
    if (body.status === 'error') throw new Error(`AssemblyAI transcription failed: ${body.error ?? 'unknown error'}`);
  }
  throw new Error('AssemblyAI transcription did not finish in time.');
}

/** ElevenLabs Scribe: multipart upload to /v1/speech-to-text. */
async function transcribeElevenLabs(
  spec: TranscriptionSpec,
  audio: Uint8Array,
  options: TranscribeOptions,
): Promise<string> {
  const form = new FormData();
  form.append('model_id', spec.modelName);
  if (options.language) form.append('language_code', options.language);
  form.append('file', new Blob([audio.slice()], { type: 'audio/wav' }), 'audio.wav');
  const root = spec.baseUrl?.trim().replace(/\/+$/, '') || 'https://api.elevenlabs.io';
  const response = await (options.fetch ?? fetch)(`${root}/v1/speech-to-text`, {
    method: 'POST',
    headers: { 'xi-api-key': spec.apiKey.trim() },
    body: form,
    signal: options.abortSignal,
  });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { text?: string };
  return (body.text ?? '').trim();
}

/** Turns a recording into text with the chosen voice model: '' when nothing was heard. Throws the provider's error. */
export async function transcribeAudio(
  spec: TranscriptionSpec,
  audio: Uint8Array,
  options: TranscribeOptions = {},
): Promise<string> {
  const { kind, modelName, apiKey } = spec;
  // A recording is short: a request that stalls must end, not leave the composer in "Transcribing…" forever.
  const timeout = AbortSignal.timeout(120_000);
  const bounded: TranscribeOptions = {
    ...options,
    abortSignal: options.abortSignal ? AbortSignal.any([options.abortSignal, timeout]) : timeout,
  };
  if (kind === 'deepgram') return transcribeDeepgram(spec, audio, bounded);
  if (kind === 'assemblyai') return transcribeAssemblyAI(spec, audio, bounded);
  if (kind === 'elevenlabs') return transcribeElevenLabs(spec, audio, bounded);
  let model;
  if (kind === 'openai' || kind === 'openai-compatible' || kind === 'groq' || kind === 'mistral') {
    const baseURL = kind === 'openai' ? spec.baseUrl?.trim() || undefined : openAICompatibleBaseUrl(kind, spec.baseUrl);
    if (kind === 'openai-compatible' && !baseURL) throw new Error('openai-compatible needs a base URL');
    if (!apiKey.trim() && kind !== 'openai-compatible') throw new Error(`${kind} needs an API key`);
    model = createOpenAI({
      apiKey: apiKey.trim() || 'not-needed',
      ...(spec.headers && Object.keys(spec.headers).length ? { headers: spec.headers } : {}),
      ...(baseURL ? { baseURL } : {}),
      fetch: bounded.fetch,
    }).transcription(modelName);
  } else if (kind === 'gemini') {
    if (!apiKey.trim()) throw new Error('gemini needs an API key');
    const baseURL = spec.baseUrl?.trim() ? { baseURL: spec.baseUrl.trim() } : {};
    model = createGoogle({ apiKey, ...baseURL, fetch: bounded.fetch }).transcription(modelName);
  } else throw new Error(`${kind} has no voice models`);
  try {
    const result = await transcribe({
      model,
      audio,
      providerOptions: languageOptions(kind, bounded.language) as never,
      maxRetries: 1,
      abortSignal: bounded.abortSignal,
    });
    return result.text.trim();
  } catch (error) {
    // The SDK throws when the model heard nothing; that is an empty transcript, not a failure.
    if (NoTranscriptGeneratedError.isInstance(error)) return '';
    throw error;
  }
}
