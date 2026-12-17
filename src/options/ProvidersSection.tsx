// Settings → Providers: the default model with its reasoning effort and context window, then voice input, whose voice
// model comes from an OpenAI or Gemini provider, then the list of providers with their keys, base URLs and models. Test models calls
// src/llm from this page; settings are written through chrome.storage, with no worker command.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { listModels, MAX_CONTEXT_WINDOW, MIN_CONTEXT_WINDOW } from '@src/llm';
import type { ConnectionResult, ModelList, ProviderKind } from '@src/llm';
import type { ProxyEnv } from '@src/llm/proxy';
import type { ReasoningEffort } from '@src/llm/catalogue';
import { kindSupportsChat, kindSupportsTranscription } from '@src/llm/providers';
import { voiceModelsFor } from '@src/llm/transcribe';
import {
  autoWindow,
  capabilityOf,
  DEFAULT_SETTINGS,
  findModel,
  keysStorage,
  LOCAL_KINDS,
  providerUses,
  providersStorage,
  setContextWindow,
  settingsStorage,
  windowFromText,
  withBaseUrl,
} from '@src/store/settings';
import type { ModelEntry, ProviderConfig, ProviderUse } from '@src/store/settings';
import type { ModelRef } from '@src/store/types';
import { newId } from '@src/store/conversations';
import { Button, Input, Notice, Select } from '@src/ui/components';
import { SettingsCard } from './SettingsCard';
import { VoiceCard } from './VoiceCard';
import { listProblem, saveTest, testModel, wholeTestOnAdd } from './model-test';
import { formatHeaderLines, parseHeaderLines } from './headers';
import { effortRow } from '@src/side-panel/ModelMenu';
import { useStorage } from '@src/ui/hooks';
import { CheckIcon, ChevronIcon, CloseIcon, EyeIcon, EyeOffIcon, PlusIcon, TrashIcon } from '@src/ui/icons';
import { t } from '@src/ui/i18n';
import type { MessageKey } from '@src/ui/i18n';

/** A kind of provider. `keyUrl` is the page where the provider's console makes an API key, linked under its key field. */
interface KindInfo {
  kind: ProviderKind;
  label: string;
  needsKey: boolean;
  baseUrl?: string;
  keyUrl?: string;
}

export const KINDS: KindInfo[] = [
  { kind: 'anthropic', label: 'Anthropic', needsKey: true, keyUrl: 'https://platform.claude.com/settings/keys' },
  { kind: 'openai', label: 'OpenAI', needsKey: true, keyUrl: 'https://platform.openai.com/api-keys' },
  { kind: 'gemini', label: 'Google Gemini', needsKey: true, keyUrl: 'https://aistudio.google.com/apikey' },
  { kind: 'openrouter', label: 'OpenRouter', needsKey: true },
  { kind: 'bedrock', label: 'AWS Bedrock', needsKey: true, baseUrl: 'us-east-1' },
  { kind: 'ollama', label: 'Ollama', needsKey: false, baseUrl: 'http://localhost:11434' },
  { kind: 'lmstudio', label: 'LM Studio', needsKey: false, baseUrl: 'http://localhost:1234' },
  { kind: 'openai-compatible', label: 'OpenAI-compatible', needsKey: false, baseUrl: '' },
  { kind: 'groq', label: 'Groq', needsKey: true, keyUrl: 'https://console.groq.com/keys' },
  { kind: 'mistral', label: 'Mistral', needsKey: true, keyUrl: 'https://admin.mistral.ai/organization/api-keys' },
  { kind: 'deepgram', label: 'Deepgram', needsKey: true, keyUrl: 'https://console.deepgram.com/' },
  { kind: 'assemblyai', label: 'AssemblyAI', needsKey: true, keyUrl: 'https://www.assemblyai.com/app/api-keys' },
  { kind: 'elevenlabs', label: 'ElevenLabs', needsKey: true, keyUrl: 'https://elevenlabs.io/app/settings/api-keys' },
];

const EMPTY_PROVIDERS: ProviderConfig[] = [];
const EMPTY_KEYS: Record<string, string> = {};

/**
 * Presets: cloud endpoints that speak chat completions, added as OpenAI-compatible providers but listed and named as
 * providers of their own.
 */
const PRESETS: Array<{ id: string; label: string; baseUrl: string; keyUrl: string }> = [
  {
    id: 'xai',
    label: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai/team/default/api-keys',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
];

/**
 * The Add a provider list: the vendors' own APIs (OpenAI, Anthropic, Google Gemini, then AWS Bedrock), with the
 * presets among them as providers of their own, then OpenRouter, the local servers and any other OpenAI-compatible
 * endpoint.
 */
const VENDORS: ProviderKind[] = ['openai', 'anthropic', 'gemini', 'bedrock'];
const CHOICES: Array<{ value: string; label: string }> = [
  ...VENDORS.map(kind => ({ value: kind, label: kindInfo(kind).label })),
  ...PRESETS.map(p => ({ value: p.id, label: p.label })),
  ...KINDS.filter(k => !VENDORS.includes(k.kind)).map(k => ({ value: k.kind, label: k.label })),
];
const USE_CHOICES: Array<{ value: ProviderUse; label: MessageKey }> = [
  { value: 'chat', label: 'models.useChat' },
  { value: 'transcribe', label: 'models.useTranscribe' },
  { value: 'both', label: 'models.useBoth' },
];

/** The kind a menu choice adds; presets are OpenAI-compatible endpoints. */
function kindOfChoice(choice: string): ProviderKind {
  return PRESETS.some(p => p.id === choice) ? 'openai-compatible' : (choice as ProviderKind);
}

/** Whether a kind can be added for this use. */
function kindFitsUse(kind: ProviderKind, use: ProviderUse): boolean {
  return (use !== 'transcribe' || kindSupportsTranscription(kind)) && (use !== 'chat' || kindSupportsChat(kind));
}

function kindInfo(kind: ProviderKind) {
  return KINDS.find(k => k.kind === kind)!;
}

/** Whether a provider needs a key: its kind does, or it is a preset, a cloud service that always does. */
function needsKey(provider: ProviderConfig): boolean {
  return kindInfo(provider.kind).needsKey || PRESETS.some(p => p.baseUrl === provider.baseUrl);
}

/**
 * The page where a provider's key is made: its kind's, or its preset's, found by its address. None for an Anthropic card
 * with an address of its own, whose key comes from that service, not from Anthropic.
 */
function keyUrlOf(provider: ProviderConfig): string | undefined {
  if (provider.kind === 'anthropic' && provider.baseUrl?.trim()) return undefined;
  return kindInfo(provider.kind).keyUrl ?? PRESETS.find(p => p.baseUrl === provider.baseUrl)?.keyUrl;
}

/** The hint in a card's address field: the region for Bedrock, the address used when the field is empty for the others. */
function addressPlaceholder(info: KindInfo): string {
  if (info.kind === 'bedrock') return 'us-east-1';
  if (info.kind === 'anthropic') return 'https://api.anthropic.com';
  return info.baseUrl || 'http://localhost:8000/v1';
}

/** "Get an API key", a link to the provider's key page in a new tab. */
export function KeyLink({ href }: { href: string }) {
  return (
    <a className="self-start text-sm text-nb-link underline" href={href} target="_blank" rel="noreferrer">
      {t('models.getKey')}
    </a>
  );
}

function updateProvider(id: string, patch: Partial<ProviderConfig>): Promise<void> {
  return providersStorage.set(list => list.map(p => (p.id === id ? { ...p, ...patch } : p)));
}

const ICON_BUTTON =
  'rounded-md p-1.5 text-nb-muted hover:bg-nb-surface hover:text-nb-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent';

export function ProvidersSection() {
  const providers = useStorage(providersStorage, EMPTY_PROVIDERS);
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);

  const add = async (choice: string, use: ProviderUse) => {
    const preset = PRESETS.find(p => p.id === choice);
    const kind = kindOfChoice(choice);
    const info = kindInfo(kind);
    const provider: ProviderConfig = {
      id: newId(),
      kind,
      name: preset?.label ?? info.label,
      baseUrl: preset?.baseUrl ?? info.baseUrl,
      models: [],
      use,
    };
    await providersStorage.set(list => [...list, provider]);
  };

  const choices = providers.flatMap(p =>
    providerUses(p) === 'transcribe'
      ? []
      : p.models
          .filter(m => !m.noToolCalling)
          .map(m => ({ value: `${p.id}\u0000${m.name}`, label: `${p.name} · ${m.name}` })),
  );
  const current = settings.defaultModel
    ? `${settings.defaultModel.providerId}\u0000${settings.defaultModel.model}`
    : '';
  // The effort for new conversations, the one place it is set outside the composer, offered as the picker's row is for
  // this model: none for a model that does not reason, Low to High for one that cannot stop.
  const effort = current ? effortRow(capabilityOf(providers, settings.defaultModel), settings.reasoning) : null;

  return (
    <section className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.providers')}</h2>
      <SettingsCard
        title={t('models.defaultModel')}
        description={t('models.defaultModelHint')}
        className="flex flex-wrap items-center gap-x-8 gap-y-3">
        <label className="flex min-w-0 max-w-full items-center gap-3">
          <span className="text-nb-muted">{t('models.model')}</span>
          <Select
            aria-label={t('models.defaultModel')}
            className="min-w-0 sm:max-w-xs"
            value={current}
            onChange={e => {
              const [providerId, model] = e.target.value.split('\u0000');
              void settingsStorage.set(s => ({ ...s, defaultModel: providerId ? { providerId, model } : null }));
            }}>
            <option value="">{t('models.none')}</option>
            {choices.map(c => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </label>
        {effort ? (
          <label className="flex items-center gap-3">
            <span className="text-nb-muted">{t('agent.reasoning')}</span>
            <Select
              aria-label={t('agent.reasoning')}
              value={effort.shown}
              onChange={e => void settingsStorage.set(s => ({ ...s, reasoning: e.target.value as ReasoningEffort }))}>
              {effort.pills.map(value => (
                <option key={value} value={value}>
                  {t(`reasoning.${value}`)}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {current && settings.defaultModel ? (
          <WindowField key={current} model={settings.defaultModel} providers={providers} />
        ) : null}
      </SettingsCard>
      <VoiceCard />
      <SettingsCard title={t('settings.nav.providers')} className="flex flex-col gap-4">
        <Notice tone="ok">{t('models.keysNote')}</Notice>
        {providers.length ? (
          <ul className="divide-y divide-nb-border border-y border-nb-border">
            {providers.map(p => (
              <ProviderItem key={p.id} provider={p} />
            ))}
          </ul>
        ) : null}
        <AddProvider onAdd={(choice, use) => void add(choice, use)} />
      </SettingsCard>
    </section>
  );
}

/**
 * The default model's context window: "Auto (N)" with the window it runs at when nothing is set, or the number the user
 * typed, stored on the model's entry so it holds wherever the model runs. Enter or leaving the field stores it; an
 * emptied field returns to Auto; a number out of range is not stored, and the field says so.
 */
/** A number of tokens with ASCII digits and comma groups, which the field reads back whatever the browser's locale. */
const tokens = (n: number) => n.toLocaleString('en-US');

function WindowField({ model, providers }: { model: ModelRef; providers: ProviderConfig[] }) {
  const set = findModel(providers, model)?.model.overrides?.contextWindow;
  const auto = autoWindow(providers, model);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  // Read from the field itself, so a submit right after typing sees what was typed.
  const save = (text: string) => {
    const value = windowFromText(text);
    if (value === undefined) return setInvalid(true);
    setInvalid(false);
    setDraft(null);
    if (value !== (set ?? null)) void setContextWindow(model, value);
  };
  return (
    <form
      className="flex flex-wrap items-center gap-x-3 gap-y-1"
      onSubmit={e => {
        e.preventDefault();
        const field = e.currentTarget.querySelector('input');
        if (field) save(field.value);
      }}>
      <label className="flex items-center gap-3">
        <span className="text-nb-muted">{t('models.contextWindow')}</span>
        <Input
          aria-label={t('models.contextWindow')}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'context-window-range' : undefined}
          inputMode="numeric"
          className="w-40"
          value={draft ?? (set ? tokens(set) : '')}
          placeholder={auto ? t('models.contextWindowAuto', { tokens: tokens(auto) }) : ''}
          onChange={e => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
          // Leaving the field stores only an edit.
          onBlur={e => draft !== null && save(e.target.value)}
        />
      </label>
      {invalid ? (
        <span id="context-window-range" role="alert" className="text-sm text-nb-muted">
          {t('models.contextWindowRange', {
            min: tokens(MIN_CONTEXT_WINDOW),
            max: tokens(MAX_CONTEXT_WINDOW),
          })}
        </span>
      ) : null}
    </form>
  );
}

/**
 * "Add a provider": the menu of kinds and presets, then the button, centred under the providers and set apart from
 * the last one by more space.
 */
function AddProvider({ onAdd }: { onAdd: (choice: string, use: ProviderUse) => void }) {
  const [use, setUse] = useState<ProviderUse>('chat');
  const choices = CHOICES.filter(c => kindFitsUse(kindOfChoice(c.value), use));
  const [choice, setChoice] = useState<string>(choices[0].value);
  const current = choices.some(c => c.value === choice) ? choice : choices[0].value;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-4 self-center">
      <ChoiceMenu
        label={t('models.use')}
        choices={USE_CHOICES.map(u => ({ value: u.value, label: t(u.label) }))}
        value={use}
        onChoose={value => setUse(value as ProviderUse)}
      />
      <ChoiceMenu label={t('models.addProvider')} choices={choices} value={current} onChoose={setChoice} />
      <Button
        variant="primary"
        className="inline-flex items-center gap-1.5 border border-nb-accent"
        onClick={() => onAdd(current, use)}>
        <PlusIcon size={16} />
        {t('models.addProvider')}
      </Button>
    </div>
  );
}

/**
 * A menu in place of a select, so it can open above its button when there is not room for it below (the browser
 * places a native select's list itself). Built like the composer's mode menu: arrow keys move, Escape closes.
 */
function ChoiceMenu({
  label,
  choices,
  value,
  onChoose,
}: {
  label: string;
  choices: Array<{ value: string; label: string }>;
  value: string;
  onChoose: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const current = choices.find(c => c.value === value) ?? choices[0];

  // Measured before the menu is painted: above when it does not fit below and there is more room above.
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const box = button.current.getBoundingClientRect();
    const below = window.innerHeight - box.bottom;
    setAbove(menu.current.offsetHeight + 8 > below && box.top > below);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={`${label}: ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        data-label={label}
        data-value={current.value}
        className="flex items-center gap-2 rounded-lg border border-nb-border bg-nb-bg py-1.5 pl-2.5 pr-2 text-sm focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25"
        onClick={() => setOpen(o => !o)}>
        {current.label}
        <ChevronIcon size={14} className={`transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open ? (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            } else if (e.key === 'Tab') {
              setOpen(false);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
              const at = items.indexOf(document.activeElement as HTMLElement);
              items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
            }
          }}
          className={`absolute left-0 z-10 flex w-56 flex-col rounded-xl border border-nb-border bg-nb-bg p-1 text-sm shadow-pop ${above ? 'bottom-full mb-1' : 'top-full mt-1'}`}>
          {choices.map(c => (
            <button
              key={c.value}
              type="button"
              role="menuitemradio"
              aria-checked={c.value === value}
              data-value={c.value}
              className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-left hover:bg-nb-surface focus-visible:bg-nb-surface focus-visible:outline-none"
              onClick={() => {
                close();
                onChoose(c.value);
              }}>
              <span className="flex-1">{c.label}</span>
              <CheckIcon size={16} className={c.value === value ? 'text-nb-accent' : 'invisible'} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** One line of a provider: a muted name at the left, the field or fields at the right. */
function setProxy(id: string, patch: Partial<ProxyEnv>): Promise<void> {
  return providersStorage.set(list =>
    list.map(p => {
      if (p.id !== id) return p;
      const proxy: ProxyEnv = { ...p.proxy, ...patch };
      for (const key of Object.keys(proxy) as Array<keyof ProxyEnv>) if (!proxy[key]?.trim()) delete proxy[key];
      const rest: ProviderConfig = { ...p };
      delete rest.proxy;
      return Object.keys(proxy).length ? { ...rest, proxy } : rest;
    }),
  );
}

/** HTTP_PROXY, HTTPS_PROXY, ALL_PROXY and NO_PROXY for one provider's calls. */
function ProxyFields({ provider }: { provider: ProviderConfig }) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    void chrome.permissions
      ?.contains({ permissions: ['proxy'] })
      .then(setAllowed)
      .catch(() => setAllowed(false));
  }, []);
  const field = (key: keyof ProxyEnv, label: MessageKey, placeholder: string) => (
    <label className="flex flex-col gap-1 text-xs text-nb-muted">
      {t(label)}
      <Input
        aria-label={t(label)}
        className="w-full sm:max-w-sm"
        value={provider.proxy?.[key] ?? ''}
        placeholder={placeholder}
        onChange={e => void setProxy(provider.id, { [key]: e.target.value })}
      />
    </label>
  );
  return (
    <div className="sm:col-span-2">
      <details className="rounded border border-nb-border p-2 text-sm">
        <summary className="cursor-pointer">{t('models.proxy')}</summary>
        <p className="mt-1 text-xs text-nb-muted">{t('models.proxyHint')}</p>
        <div className="mt-2 flex flex-col gap-2">
          {field('httpProxy', 'models.proxyHttp', 'http://127.0.0.1:8080')}
          {field('httpsProxy', 'models.proxyHttps', 'http://127.0.0.1:8080')}
          {field('allProxy', 'models.proxyAll', 'socks5://127.0.0.1:1080')}
          {field('noProxy', 'models.proxyNo', 'localhost, .internal.example')}
          {allowed === false ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                onClick={() => {
                  void chrome.permissions
                    ?.request({ permissions: ['proxy'] })
                    .then(ok => setAllowed(!!ok))
                    .catch(() => setAllowed(false));
                }}>
                {t('models.proxyAllow')}
              </Button>
              <span className="text-xs text-nb-muted">{t('models.proxyNotAllowed')}</span>
            </div>
          ) : null}
          {allowed === true ? <span className="text-xs text-nb-muted">{t('models.proxyAllowed')}</span> : null}
        </div>
      </details>
    </div>
  );
}

/** Extra HTTP headers as lines; saved on blur, and stored only when valid lines exist. */
function HeadersField({ provider }: { provider: ProviderConfig }) {
  const saved = formatHeaderLines(provider.headers);
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  return (
    <>
      <textarea
        aria-label={t('models.headers')}
        rows={2}
        className="w-full resize-y rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 font-mono text-sm focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25 sm:max-w-sm"
        placeholder={'X-Custom-Header: value'}
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={() => {
          const headers = parseHeaderLines(draft);
          if (formatHeaderLines(headers) === saved) return;
          void providersStorage.set(list =>
            list.map(p => {
              if (p.id !== provider.id) return p;
              const rest = { ...p };
              delete rest.headers;
              return headers ? { ...rest, headers } : rest;
            }),
          );
        }}
      />
      <span className="text-xs text-nb-muted">{t('models.headersHint')}</span>
    </>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="text-nb-muted sm:pt-1.5">{label}</span>
      <div className="flex min-w-0 flex-col gap-2">{children}</div>
    </>
  );
}

/**
 * One provider in the list: its name and kind, Test models (for all its models) and a bin, then its name, key and
 * address as compact lines, and its models as chips that show a remove icon on hover. Saving a key lists the provider's
 * models, so a key the provider refuses shows at once; Ollama and LM Studio, which take no key, list on List models.
 */
function ProviderItem({ provider }: { provider: ProviderConfig }) {
  const keys = useStorage(keysStorage, EMPTY_KEYS);
  const info = kindInfo(provider.kind);
  const local = LOCAL_KINDS.has(provider.kind) || provider.kind === 'openai-compatible';
  const uses = providerUses(provider);
  const hasChat = uses !== 'transcribe';
  const hasTranscribe = uses !== 'chat';
  const [newModel, setNewModel] = useState('');
  const [listed, setListed] = useState<ModelList>({ models: [], hidden: [] });
  const [showAll, setShowAll] = useState(false);
  const [listing, setListing] = useState(false);
  const [listError, setListError] = useState<{ message: string; originRefused: boolean } | null>(null);
  // Counts the lists asked for, so only the latest one's answer is shown.
  const listAsked = useRef(0);
  const [testingModels, setTestingModels] = useState<ReadonlySet<string>>(new Set());
  const [results, setResults] = useState<Record<string, ConnectionResult>>({});
  const queue = useRef<Promise<void>>(Promise.resolve());
  const testing = testingModels.size > 0;
  const key = keys[provider.id] ?? '';
  const keyUrl = keyUrlOf(provider);
  const name = provider.name.trim();

  /** Lists the models with `apiKey`, the key just saved when called on saving it. */
  const fetchModels = async (apiKey = key) => {
    const asked = ++listAsked.current;
    setListError(null);
    setListing(true);
    try {
      const list = await listModels({
        kind: provider.kind,
        apiKey,
        baseUrl: provider.baseUrl,
        ...(provider.headers && Object.keys(provider.headers).length ? { headers: provider.headers } : {}),
      });
      if (asked !== listAsked.current) return;
      setListed(list);
      setShowAll(!list.models.length);
    } catch (error) {
      if (asked !== listAsked.current) return;
      setListed({ models: [], hidden: [] });
      setListError(listProblem(error, local));
    } finally {
      if (asked === listAsked.current) setListing(false);
    }
  };

  const addModel = async (model: string) => {
    const trimmed = model.trim();
    if (!trimmed || provider.models.some(m => m.name === trimmed)) return;
    await updateProvider(provider.id, { models: [...provider.models, { name: trimmed }] });
    setNewModel('');
    runTests([trimmed], 'add');
  };

  /**
   * Tests models one at a time: `whole` for Test models; `add` for a model added, a key saved or a base URL
   * changed, which runs the whole test on a cloud endpoint and reads only the API on a local one. A kind that needs a
   * key waits for it. A queued test reads the provider and its key when its turn comes, and is skipped if the address
   * changed since it was queued, so a key never goes to an address it was not tested with.
   */
  const runTests = (names: string[], mode: 'whole' | 'add') => {
    void providersStorage.get().then(list => {
      const queuedAt = list.find(p => p.id === provider.id)?.baseUrl ?? '';
      for (const modelName of names) enqueue(modelName, mode, queuedAt);
    });
  };

  const enqueue = (modelName: string, mode: 'whole' | 'add', queuedAt: string) => {
    setTestingModels(prev => new Set(prev).add(modelName));
    queue.current = queue.current.then(async () => {
      const fresh = (await providersStorage.get()).find(p => p.id === provider.id);
      const usedKey = (await keysStorage.get())[provider.id] ?? '';
      if (
        fresh?.models.some(m => m.name === modelName) &&
        (fresh.baseUrl ?? '') === queuedAt &&
        !(needsKey(fresh) && !usedKey)
      ) {
        const test = await testModel(fresh, modelName, usedKey, mode === 'whole' || wholeTestOnAdd(fresh));
        const r = test.result;
        if (r) setResults(prev => ({ ...prev, [modelName]: r }));
        await saveTest(fresh.id, fresh.baseUrl, modelName, test);
      }
      setTestingModels(prev => {
        const next = new Set(prev);
        next.delete(modelName);
        return next;
      });
    });
  };

  const testAll = () => {
    setResults({});
    runTests(
      provider.models.map(m => m.name),
      'whole',
    );
  };

  // The base URL as it was when its field was entered, to test again on leaving it changed.
  const urlAtFocus = useRef<string | null>(null);
  // What the last list offers in the picker: the likely models, or all of them after "Show all".
  const listedChoices = showAll ? [...listed.models, ...listed.hidden] : listed.models;

  const keyLabel = needsKey(provider) ? t('models.apiKey') : t('models.apiKeyOptional');
  const problems = provider.models.flatMap(m => {
    const r = results[m.name];
    return r && !(r.ok && r.toolCalling) ? [{ name: m.name, result: r }] : [];
  });

  return (
    <li className="flex flex-col gap-3 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{name || info.label}</span>
        {name && name !== info.label && !PRESETS.some(p => p.label === name) ? (
          <span className="text-sm text-nb-muted">{info.label}</span>
        ) : null}
        <span className="text-xs text-nb-muted">
          {t(uses === 'both' ? 'models.useBoth' : uses === 'chat' ? 'models.useChat' : 'models.useTranscribe')}
        </span>
        <span className="flex-1" />
        {hasChat ? (
          <Button onClick={testAll} disabled={testing || !provider.models.length}>
            {testing ? t('models.testing') : t('models.test')}
          </Button>
        ) : null}
        <button
          type="button"
          aria-label={t('models.removeProvider')}
          title={t('models.removeProvider')}
          className={ICON_BUTTON}
          onClick={() => {
            void providersStorage.set(list => list.filter(p => p.id !== provider.id));
            void keysStorage.set(({ [provider.id]: _removed, ...rest }) => rest);
          }}>
          <TrashIcon size={16} />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-y-2">
        <Line label={t('models.providerName')}>
          <DraftField
            label={t('models.providerName')}
            saveLabel={t('models.saveName')}
            saved={provider.name}
            onSave={value => void updateProvider(provider.id, { name: value })}
          />
        </Line>
        {provider.kind !== 'ollama' && provider.kind !== 'lmstudio' ? (
          <Line label={keyLabel}>
            <KeyField
              label={keyLabel}
              saved={key}
              onSave={value =>
                void keysStorage
                  .set(k => ({ ...k, [provider.id]: value }))
                  .then(() => {
                    if (!hasChat) return;
                    // An OpenAI-compatible endpoint lists only once it has an address.
                    if (provider.kind !== 'openai-compatible' || provider.baseUrl) void fetchModels(value);
                    runTests(
                      provider.models.map(m => m.name),
                      'add',
                    );
                  })
              }
              onClear={() => {
                // A list still running for the old key is dropped, and its refusal goes with it.
                listAsked.current++;
                setListing(false);
                setListError(null);
                void keysStorage.set(({ [provider.id]: _cleared, ...rest }) => rest);
              }}
            />
            {provider.kind === 'bedrock' ? (
              <span className="text-sm text-nb-muted">{t('models.bedrockKey')}</span>
            ) : null}
            {keyUrl && !key ? <KeyLink href={keyUrl} /> : null}
          </Line>
        ) : null}
        {/* Anthropic's address is optional: empty is Anthropic's own API, else a proxy or a service that speaks it. */}
        {local || provider.kind === 'bedrock' || provider.kind === 'anthropic' ? (
          <Line label={provider.kind === 'bedrock' ? t('models.region') : t('models.baseUrl')}>
            <Input
              aria-label={provider.kind === 'bedrock' ? t('models.region') : t('models.baseUrl')}
              className="w-full sm:max-w-sm"
              value={provider.baseUrl ?? ''}
              placeholder={addressPlaceholder(info)}
              onChange={e => {
                const baseUrl = e.target.value;
                void providersStorage.set(list => list.map(p => (p.id === provider.id ? withBaseUrl(p, baseUrl) : p)));
              }}
              onFocus={() => (urlAtFocus.current = provider.baseUrl ?? '')}
              onBlur={() => {
                if (urlAtFocus.current !== null && urlAtFocus.current !== (provider.baseUrl ?? '')) {
                  // Saving the key listed Anthropic's models from the old address, or failed there: list them again
                  // from the new one, so its list and its refusal are the ones shown.
                  if (provider.kind === 'anthropic' && key) void fetchModels();
                  runTests(
                    provider.models.map(m => m.name),
                    'add',
                  );
                }
                urlAtFocus.current = null;
              }}
            />
          </Line>
        ) : null}
        {provider.kind === 'openai-compatible' ? (
          <Line label={t('models.headers')}>
            <HeadersField provider={provider} />
          </Line>
        ) : null}
        <ProxyFields provider={provider} />
        {hasTranscribe && !hasChat ? (
          <Line label={t('models.voiceModels')}>
            <span className="text-sm text-nb-muted">
              {voiceModelsFor(provider.kind)
                .map(m => m.label)
                .join(', ') || t('models.transcribeOnly')}
            </span>
            <span className="text-xs text-nb-muted">{t('models.transcribeCardHint')}</span>
          </Line>
        ) : null}
        {hasChat ? (
          <Line label={t('models.models')}>
            {provider.models.length ? (
              <ul className="mb-2 flex flex-wrap gap-2" aria-label={t('models.models')}>
                {provider.models.map(m => (
                  <ModelChip
                    key={m.name}
                    model={m}
                    result={results[m.name]}
                    testing={testingModels.has(m.name)}
                    onRemove={() =>
                      void updateProvider(provider.id, { models: provider.models.filter(x => x.name !== m.name) })
                    }
                  />
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={t('models.addModel')}
                className="w-48"
                value={newModel}
                placeholder={t('models.modelNamePlaceholder')}
                onChange={e => setNewModel(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') void addModel(newModel);
                }}
              />
              <Button onClick={() => void addModel(newModel)}>{t('common.add')}</Button>
              <Select
                aria-label={t('models.pickListed')}
                className="w-48"
                value=""
                disabled={!listedChoices.length}
                onChange={e => {
                  if (e.target.value) void addModel(e.target.value);
                }}>
                <option value="">{t('models.pickListed')}</option>
                {listedChoices.map(n => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
              <Button variant="ghost" onClick={() => void fetchModels()}>
                {t('models.fetchModels')}
              </Button>
              {listing ? (
                <span className="text-nb-muted">{t('models.listing')}</span>
              ) : (
                <ListedCount list={listed} showAll={showAll} onShowAll={() => setShowAll(true)} />
              )}
            </div>
            {/* A name typed or picked is not kept until Add is pressed, which a user may not know. */}
            {newModel.trim() && !provider.models.some(m => m.name === newModel.trim()) ? (
              <p className="text-nb-muted">{t('models.addHint')}</p>
            ) : null}
          </Line>
        ) : null}
      </div>
      {listError ? (
        listError.originRefused ? (
          <OriginFix kind={provider.kind} />
        ) : (
          <Notice tone="error">{listError.message}</Notice>
        )
      ) : null}
      {problems.map(({ name: model, result }) =>
        result.ok ? (
          <Notice key={model} tone="warn">
            <span className="font-mono">{model}</span>: {t('models.testNoTools')}
          </Notice>
        ) : result.originRefused ? (
          <OriginFix key={model} kind={provider.kind} />
        ) : (
          <Notice key={model} tone="error">
            <span className="font-mono">{model}</span>: {result.error}
          </Notice>
        ),
      )}
    </li>
  );
}

/**
 * A field whose change is kept as a draft until it is saved with the check (or Enter) or dropped with the cross (or
 * Escape); the two buttons show only while the draft differs from the saved value. Used for the name.
 */
function DraftField({
  label,
  saveLabel,
  saved,
  onSave,
}: {
  label: string;
  saveLabel: string;
  saved: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const changed = draft !== null && draft !== saved;
  const save = () => {
    if (draft === null) return;
    onSave(draft.trim());
    setDraft(null);
  };
  return (
    <div className="flex items-center gap-1">
      <Input
        aria-label={label}
        className="w-full sm:max-w-sm"
        autoComplete="off"
        value={draft ?? saved}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && changed) save();
          else if (e.key === 'Escape' && draft !== null) {
            e.stopPropagation();
            setDraft(null);
          }
        }}
      />
      {changed ? (
        <>
          <button
            type="button"
            aria-label={saveLabel}
            title={saveLabel}
            className="rounded-md p-1.5 text-emerald-700 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent dark:text-emerald-400 dark:hover:bg-emerald-950"
            onClick={save}>
            <CheckIcon size={16} />
          </button>
          <button
            type="button"
            aria-label={t('common.cancel')}
            title={t('common.cancel')}
            className={ICON_BUTTON}
            onClick={() => setDraft(null)}>
            <CloseIcon size={16} />
          </button>
        </>
      ) : null}
    </div>
  );
}

/**
 * The API key. Before it is saved it is a draft, hidden as it is typed, which the eye shows in plain text so it can be
 * checked; the check (or Enter) saves it and the cross (or Escape) drops it. Once saved it is not shown and cannot be
 * edited, only cleared with the red cross after the field, which shows on hover or keyboard focus, as a model chip's
 * does; a new key is typed in its place.
 */
function KeyField({
  label,
  saved,
  onSave,
  onClear,
}: {
  label: string;
  saved: string;
  onSave: (value: string) => void;
  onClear: () => void;
}) {
  const [draft, setDraft] = useState('');
  if (saved) {
    return (
      <div className="group flex items-center gap-1">
        <Input aria-label={label} className="w-full text-nb-muted sm:max-w-sm" readOnly value={'•'.repeat(16)} />
        <button
          type="button"
          aria-label={t('models.clearKey')}
          title={t('models.clearKey')}
          className="rounded-md p-1.5 text-red-600 opacity-0 hover:bg-red-50 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent group-hover:opacity-100 dark:text-red-400 dark:hover:bg-red-950"
          onClick={onClear}>
          <CloseIcon size={16} />
        </button>
      </div>
    );
  }
  const typed = draft.trim();
  const save = () => {
    if (!typed) return;
    onSave(typed);
    setDraft('');
  };
  return (
    <div className="flex items-center gap-1">
      <KeyInput
        label={label}
        className="w-full sm:max-w-sm"
        value={draft}
        onChange={setDraft}
        onKeyDown={e => {
          if (e.key === 'Enter') save();
          else if (e.key === 'Escape' && draft) {
            e.stopPropagation();
            setDraft('');
          }
        }}
      />
      {typed ? (
        <>
          <button
            type="button"
            aria-label={t('models.saveKey')}
            title={t('models.saveKey')}
            className="rounded-md p-1.5 text-emerald-700 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent dark:text-emerald-400 dark:hover:bg-emerald-950"
            onClick={save}>
            <CheckIcon size={16} />
          </button>
          <button
            type="button"
            aria-label={t('common.cancel')}
            title={t('common.cancel')}
            className={ICON_BUTTON}
            onClick={() => setDraft('')}>
            <CloseIcon size={16} />
          </button>
        </>
      ) : null}
    </div>
  );
}

/** A key being typed: hidden, with an eye inside the field's right end that shows it in plain text and hides it again. */
export function KeyInput({
  label,
  className = '',
  value,
  onChange,
  onKeyDown,
}: {
  label: string;
  className?: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const [shown, setShown] = useState(false);
  const toggle = shown ? t('models.hideKey') : t('models.showKey');
  return (
    <div className={`relative min-w-0 ${className}`}>
      <Input
        aria-label={label}
        className="w-full pr-9"
        type={shown ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        aria-label={toggle}
        title={toggle}
        className={`absolute right-1 top-1/2 -translate-y-1/2 ${ICON_BUTTON}`}
        onClick={() => setShown(s => !s)}>
        {shown ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
      </button>
    </div>
  );
}

/** A model as a chip: a check once it passed the test, "no tool calling" when it failed it, and remove on hover. */
function ModelChip({
  model,
  result,
  testing,
  onRemove,
}: {
  model: ModelEntry;
  result?: ConnectionResult;
  /** A test of this model is running or waiting its turn. */
  testing: boolean;
  onRemove: () => void;
}) {
  const passed = result?.ok && result.toolCalling;
  return (
    <li
      title={
        passed
          ? // What the reasoning probe learnt, when it learnt something.
            `${t('models.testOk', { ms: result.ms })}${result.tested?.reasons !== undefined ? ` · ${t(result.tested.reasons ? 'models.reasons' : 'models.noReasoning')}` : ''}`
          : undefined
      }
      className={`group flex items-center gap-1.5 rounded-lg border py-1 pl-2.5 pr-1 ${model.noToolCalling ? 'border-red-300 dark:border-red-800' : 'border-nb-border'} bg-nb-surface`}>
      {passed ? <CheckIcon size={14} className="text-emerald-600 dark:text-emerald-400" /> : null}
      <span className="font-mono">{model.name}</span>
      {testing ? <span className="text-nb-muted">· {t('models.testing')}</span> : null}
      {!testing && model.noToolCalling ? (
        <span className="text-red-700 dark:text-red-300">· {t('models.noToolCalling')}</span>
      ) : null}
      <button
        type="button"
        aria-label={t('models.removeModel', { name: model.name })}
        title={t('models.removeModel', { name: model.name })}
        className="rounded p-0.5 text-nb-muted opacity-0 hover:bg-nb-bg hover:text-nb-fg focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent group-hover:opacity-100"
        onClick={onRemove}>
        <CloseIcon size={14} />
      </button>
    </li>
  );
}

function platform(): 'mac' | 'windows' | 'linux' {
  const p = navigator.userAgent;
  if (/Mac/i.test(p)) return 'mac';
  if (/Win/i.test(p)) return 'windows';
  return 'linux';
}

/** The fix for a local server that refuses the extension's origin. */
/** "43 of 137 models listed" with Show all at its right, or "137 models listed". */
export function ListedCount({
  list,
  showAll,
  onShowAll,
}: {
  list: ModelList;
  showAll: boolean;
  onShowAll: () => void;
}) {
  const total = list.models.length + list.hidden.length;
  if (!total) return null;
  const partial = list.hidden.length > 0 && !showAll;
  return (
    <span className="text-nb-muted">
      {partial ? t('models.listedOf', { count: list.models.length, total }) : t('models.listed', { count: total })}
      {partial ? (
        <button
          type="button"
          className="ml-2 text-nb-link underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent"
          onClick={onShowAll}>
          {t('models.showAll')}
        </button>
      ) : null}
    </span>
  );
}

export function OriginFix({ kind }: { kind: ProviderKind }) {
  if (kind === 'lmstudio') return <Notice tone="warn">{t('models.fix.lmstudio')}</Notice>;
  if (kind !== 'ollama') return <Notice tone="warn">{t('models.fix.generic')}</Notice>;
  const key: MessageKey = `models.fix.ollama.${platform()}`;
  return (
    <Notice tone="warn">
      <p className="mb-1">{t('models.fix.ollama')}</p>
      <code className="block whitespace-pre-wrap font-mono">{t(key)}</code>
    </Notice>
  );
}
