// Assistant settings (Decision 22, 29; criterion 23e web half): which provider the household's own key is for,
// chosen from the providers that passed conformance, and the key itself, kept in the vault with the rest of the
// household's data and never in localStorage. A user's own key is forwarded unmetered.

import { useState } from 'react';
import { readSettings, writeSettings } from '../assistant/conversation.js';
import { PROVIDER_LABELS, PROVIDER_NAMES, type AssistantConfig, type ProviderName } from '../assistant/types.js';
import type { PlanStore } from '../state/store.js';

// Plain statements of what happens to a household's own key. Each one is true of the code: the key lives in the
// encrypted vault (never localStorage), rides one request header through the proxy, which never stores or logs it
// (apps/proxy/test/privacy.test.ts), and is not metered, so the provider's own spending limit is the only cap.
export function ownKeyStatements(name: string | null): string[] {
  const provider = name ?? 'the provider';
  const account = name ? `your ${name} account` : 'your account with the provider';
  return [
    'Your key stays in this browser. It is saved inside your plan, locked with your passphrase, like everything else you enter.',
    `We never keep your key. When you ask the assistant something, the key goes with that one question through our server to ${provider}, which needs it to answer. Our server passes it on and forgets it. It is never saved there or written to a log.`,
    'Your key is used only for questions you ask in this browser. Nobody else can use it, and we never use it for anything else.',
    `You pay ${provider} directly for what you use. With your own key there is no daily allowance from us, so set a monthly spending limit in ${account}. That limit is what protects you from a big bill.`,
    'A backup file includes your key, still locked with your passphrase.',
    `Remove takes the key out of this browser. To stop it working anywhere, also delete it in ${account}.`,
  ];
}

export function providerChoices(config: AssistantConfig | null): ProviderName[] {
  if (!config) return [...PROVIDER_NAMES];
  return PROVIDER_NAMES.filter((p) => config.providersPassing.includes(p));
}

export function AssistantSettings({ store, config, onClose }: { store: PlanStore; config: AssistantConfig | null; onClose: () => void }) {
  const current = readSettings(store);
  const choices = providerChoices(config);
  const [provider, setProvider] = useState<string>(current.provider ?? choices[0] ?? '');
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState<string | null>(current.providerKey ? 'A key is saved in this browser.' : null);
  const providerWord = PROVIDER_LABELS[provider as ProviderName] ?? null;

  const save = () => {
    const trimmed = key.trim();
    if (!trimmed || !provider) return;
    writeSettings(store, { providerKey: trimmed, provider });
    setKey('');
    setSaved('Saved.');
  };
  const clear = () => {
    writeSettings(store, {});
    setKey('');
    setSaved('Removed from this browser.');
  };

  return (
    <section className="card tint settings" data-testid="assistant-settings" aria-labelledby="assistant-settings-title">
      <div className="inline">
        <h4 id="assistant-settings-title">Assistant settings</h4>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn small quiet" onClick={onClose} data-action="close-settings">
          Close
        </button>
      </div>
      <h5 className="settings-subhead">Using your own key</h5>
      <ul className="key-statements" data-testid="own-key-statements">
        {ownKeyStatements(providerWord).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {config && (
        <p className="muted" data-testid="metered-provider">
          {config.assistantAvailable
            ? `Without your own key, the assistant uses this app's key for ${PROVIDER_LABELS[config.provider as ProviderName] ?? config.provider}, free up to ${config.allowances.daily} questions a day in this browser.`
            : "This app has no key of its own set up, so the assistant works only with your own key."}
        </p>
      )}
      <div className="field">
        <label htmlFor="assistant-provider">Provider for your own key</label>
        {choices.length === 0 ? (
          <p className="muted" data-testid="no-providers">
            No provider is available for your own key here yet.
          </p>
        ) : (
          <select id="assistant-provider" value={provider} onChange={(e) => setProvider(e.target.value)} data-testid="provider-picker">
            {choices.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_LABELS[p]}
              </option>
            ))}
          </select>
        )}
        {!config && <span className="help muted">The app could not reach its server, so every provider is listed.</span>}
      </div>
      <div className="field">
        <label htmlFor="assistant-key">Your own key</label>
        <input id="assistant-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={current.providerKey ? 'A key is saved; paste a new one to replace it' : 'Paste a key'} data-testid="own-key-input" />
      </div>
      <div className="inline">
        <button type="button" className="btn small" onClick={save} disabled={key.trim() === '' || choices.length === 0} data-action="save-key">
          Save
        </button>
        <button type="button" className="btn small secondary" onClick={clear} disabled={!current.providerKey} data-action="clear-key">
          Remove
        </button>
        {saved && (
          <span className="muted" data-testid="key-status">
            {saved}
          </span>
        )}
      </div>
    </section>
  );
}
