import type {ComposerDraftSnapshot, PluginComposerApi} from '@get-bb/plugin-sdk/app';

type PendingSend = {
  text: string;
  stage: string;
  cancel?: () => void;
};
type SendState = {pending: PendingSend} | {error: string} | null;

const states = new Map<string, NonNullable<SendState>>();
const listeners = new Set<() => void>();

export function subscribeToSends(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function sendState(key: string): SendState {
  return states.get(key) ?? null;
}

function update(key: string, value: SendState) {
  if (value) states.set(key, value);
  else states.delete(key);
  for (const listener of listeners) listener();
}

export async function runThreadSend(
  key: string,
  text: string,
  run: (job: {
    signal: AbortSignal;
    progress: (stage: string) => void;
    committing: () => void;
  }) => Promise<void>,
) {
  const existing = sendState(key);
  if (existing && 'pending' in existing) return;
  const abort = new AbortController();
  const cancel = () => {
    abort.abort();
    update(key, {pending: {text, stage: 'Отменяю оценку…'}});
  };
  update(key, {pending: {text, stage: 'Готовлю оценку…', cancel}});
  try {
    await run({
      signal: abort.signal,
      progress: stage => {
        if (!abort.signal.aborted) update(key, {pending: {text, stage, cancel}});
      },
      committing: () => {
        abort.signal.throwIfAborted();
        update(key, {pending: {text, stage: 'Отправляю…'}});
      },
    });
    update(key, null);
  } catch (error) {
    const result = {error: abort.signal.aborted
      ? 'Отправка отменена. Черновик сохранён.'
      : String((error as Error).message ?? error)};
    update(key, result);
    setTimeout(() => {
      if (sendState(key) === result) update(key, null);
    }, 300_000);
  }
}

// RPC rejects undefined even in optional object properties. Keep every defined value.
export function definedFields<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

export function draftInput(draft: ComposerDraftSnapshot) {
  const mentions = draft.mentions.map(({from, to, ...mention}) => {
    if (mention.kind === 'plugin') {
      const {id, provider: _provider, ...resource} = mention;
      return {start: from, end: to, resource: definedFields({...resource, itemId: id})};
    }
    return {start: from, end: to, resource: definedFields(mention)};
  });
  return [
    {type: 'text' as const, text: draft.text, mentions},
    ...draft.attachments.map(({type, path, sourceProjectId, hostId, name, mimeType, sizeBytes}) => (
      type === 'localImage'
        ? definedFields({type, path, sourceProjectId, hostId})
        : definedFields({type, path, sourceProjectId, hostId, name, mimeType, sizeBytes})
    )),
  ];
}

export function clearAcceptedDraft(composer: PluginComposerApi, original: string) {
  composer.replace(current => JSON.stringify(current) === original
    ? {text: '', mentions: [], attachments: []}
    : current);
}
