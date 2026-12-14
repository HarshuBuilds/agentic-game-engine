import { useEffect, useMemo, useState } from 'react';
import { Activity, KeyRound, Loader2, Save, Trash2, Wallet } from 'lucide-react';
import { desktopApi } from '../../api/desktop_api';
import type {
  LlmBudgets,
  LlmUsageEntry,
  LlmUsageResponse,
  SecretKey,
  SecretStatusEntry,
  SecretsStatus,
} from '../../types';
import { useToast } from '../common/Toasts';
import ToggleSwitch from '../common/ToggleSwitch';

interface ProviderDescriptor {
  key: SecretKey;
  label: string;
  hint: string;
  secret: boolean;
  placeholder: string;
}

const PROVIDERS: ProviderDescriptor[] = [
  {
    key: 'openai_api_key',
    label: 'OpenAI',
    hint: 'API key used for GPT models.',
    secret: true,
    placeholder: 'sk-...',
  },
  {
    key: 'anthropic_api_key',
    label: 'Anthropic',
    hint: 'API key used for Claude models.',
    secret: true,
    placeholder: 'sk-ant-...',
  },
  {
    key: 'gemini_api_key',
    label: 'Gemini',
    hint: 'API key used for Gemini models.',
    secret: true,
    placeholder: 'AIza...',
  },
  {
    key: 'ollama_base_url',
    label: 'Ollama',
    hint: 'Base URL of the local Ollama server.',
    secret: false,
    placeholder: 'http://localhost:11434',
  },
];

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function formatTokens(value?: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '--';
}

function formatUsd(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--';
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}

interface RecentRow {
  provider: string;
  model: string;
  tokens: string;
  cost: string;
}

function describeEntry(entry: LlmUsageEntry): RecentRow {
  const tokens = entry.usage?.total_tokens ?? entry.total_tokens ?? entry.tokens;
  const cost = entry.usage?.estimated_cost_usd ?? entry.estimated_cost_usd ?? entry.cost_usd;
  return {
    provider: entry.provider ?? '--',
    model: entry.model_used ?? entry.model ?? '--',
    tokens: formatTokens(tokens),
    cost: typeof cost === 'number' && Number.isFinite(cost) ? `$${cost.toFixed(4)}` : '--',
  };
}

export default function ProviderSettings() {
  const { push } = useToast();

  const [status, setStatus] = useState<SecretsStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [inputValues, setInputValues] = useState<Record<SecretKey, string>>({
    openai_api_key: '',
    anthropic_api_key: '',
    gemini_api_key: '',
    ollama_base_url: '',
    custom_base_url: '',
    custom_api_key: '',
    custom_model_name: '',
  });
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<SecretKey>>(new Set());
  const [customBusy, setCustomBusy] = useState(false);

  // The API returns a list of `{ key, configured, preview, source }` entries;
  // this indexes it by key so the render tree can do plain lookups.
  const secretByKey = useMemo(() => {
    const map: Partial<Record<SecretKey, SecretStatusEntry & { key: SecretKey }>> = {};
    for (const entry of status?.status ?? []) map[entry.key] = entry;
    return map;
  }, [status]);

  const [budgets, setBudgets] = useState<LlmBudgets | null>(null);
  const [budgetLimitText, setBudgetLimitText] = useState('');
  const [budgetSaving, setBudgetSaving] = useState(false);

  const [usage, setUsage] = useState<LlmUsageResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        const s = await desktopApi.getSecretsStatus();
        if (!cancelled) setStatus(s);
      } catch (err: unknown) {
        if (!cancelled)
          push(errorMessage(err, 'Failed to load provider status.'), 'error');
      } finally {
        if (!cancelled) setStatusLoading(false);
      }

      try {
        const b = await desktopApi.getLlmBudgets();
        if (!cancelled) {
          setBudgets(b);
          setBudgetLimitText(String(b.monthly_limit_usd));
        }
      } catch (err: unknown) {
        if (!cancelled) push(errorMessage(err, 'Failed to load budget settings.'), 'error');
      }

      try {
        const u = await desktopApi.getLlmUsage();
        if (!cancelled) setUsage(u);
      } catch (err: unknown) {
        if (!cancelled) push(errorMessage(err, 'Failed to load usage data.'), 'error');
      } finally {
        if (!cancelled) setUsageLoading(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [push]);

  const refreshSecrets = async () => {
    try {
      const s = await desktopApi.getSecretsStatus();
      setStatus(s);
    } catch (err: unknown) {
      push(errorMessage(err, 'Failed to refresh provider status.'), 'error');
    }
  };

  const handleSaveSecret = async (provider: ProviderDescriptor) => {
    const value = inputValues[provider.key].trim();
    if (!value) return;
    setBusyKeys((prev) => new Set(prev).add(provider.key));
    try {
      await desktopApi.saveSecret(provider.key, value);
      setInputValues((prev) => ({ ...prev, [provider.key]: '' }));
      await refreshSecrets();
      push(`${provider.label} credential saved.`, 'success');
    } catch (err: unknown) {
      push(errorMessage(err, `Failed to save the ${provider.label} credential.`), 'error');
    } finally {
      setBusyKeys((prev) => {
        const next = new Set(prev);
        next.delete(provider.key);
        return next;
      });
    }
  };

  const handleClearSecret = async (provider: ProviderDescriptor) => {
    setBusyKeys((prev) => new Set(prev).add(provider.key));
    try {
      await desktopApi.clearSecret(provider.key);
      await refreshSecrets();
      push(`${provider.label} credential cleared.`, 'success');
    } catch (err: unknown) {
      push(errorMessage(err, `Failed to clear the ${provider.label} credential.`), 'error');
    } finally {
      setBusyKeys((prev) => {
        const next = new Set(prev);
        next.delete(provider.key);
        return next;
      });
    }
  };

  const parseLimit = (): number | null => {
    const limit = Number.parseFloat(budgetLimitText);
    return Number.isFinite(limit) && limit > 0 ? limit : null;
  };

  const handleSaveCustom = async () => {
    setCustomBusy(true);
    try {
      const baseUrl = inputValues.custom_base_url.trim();
      if (!baseUrl) {
        push('Enter a Custom Provider base URL (OpenAI-compatible endpoint).', 'error');
        return;
      }
      if (inputValues.custom_api_key.trim()) {
        await desktopApi.saveSecret('custom_api_key', inputValues.custom_api_key.trim());
      }
      await desktopApi.saveSecret('custom_base_url', baseUrl);
      if (inputValues.custom_model_name.trim()) {
        await desktopApi.saveSecret('custom_model_name', inputValues.custom_model_name.trim());
      }
      setInputValues((prev) => ({ ...prev, custom_api_key: '', custom_base_url: '', custom_model_name: '' }));
      await refreshSecrets();
      push('Custom provider configured.', 'success');
    } catch (err: unknown) {
      push(errorMessage(err, 'Failed to save the custom provider.'), 'error');
    } finally {
      setCustomBusy(false);
    }
  };

  const handleSaveBudget = async () => {
    const limit = parseLimit();
    if (limit === null) {
      push('Enter a monthly limit greater than zero.', 'error');
      return;
    }
    setBudgetSaving(true);
    try {
      const saved = await desktopApi.updateLlmBudgets({
        enabled: budgets?.enabled ?? false,
        monthly_limit_usd: limit,
      });
      setBudgets(saved);
      setBudgetLimitText(String(saved.monthly_limit_usd));
      push('Budget settings saved.', 'success');
    } catch (err: unknown) {
      push(errorMessage(err, 'Failed to save budget settings.'), 'error');
    } finally {
      setBudgetSaving(false);
    }
  };

  const handleToggleBudget = async (next: boolean) => {
    if (!budgets) return;
    const parsed = parseLimit();
    if (next && parsed === null) {
      push('Set a monthly limit before enabling the budget.', 'error');
      return;
    }
    setBudgetSaving(true);
    const previous = budgets;
    setBudgets({ ...budgets, enabled: next });
    try {
      const saved = await desktopApi.updateLlmBudgets({
        enabled: next,
        monthly_limit_usd: parsed ?? budgets.monthly_limit_usd,
      });
      setBudgets(saved);
      push(next ? 'Monthly budget enforced.' : 'Monthly budget disabled.', 'success');
    } catch (err: unknown) {
      setBudgets(previous);
      push(errorMessage(err, 'Failed to update the budget.'), 'error');
    } finally {
      setBudgetSaving(false);
    }
  };

  const summary = usage?.summary;
  const recentRows = (usage?.recent ?? []).slice(0, 10).map(describeEntry);

  return (
    <div className="space-y-5">
      {/* ------------------------------ Providers ------------------------------ */}
      <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="llm-providers-heading">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-accent" />
          <h2 id="llm-providers-heading" className="text-sm font-semibold text-white">
            Providers
          </h2>
          {statusLoading && <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin text-muted" />}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Credentials are stored by the desktop backend and never leave this machine. Masked
          previews confirm what is configured.
        </p>
        {status?.warning ? (
          <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Credential store warning: {status.warning}
          </p>
        ) : null}

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {PROVIDERS.map((provider) => {
            const entry = secretByKey[provider.key];
            const busy = busyKeys.has(provider.key);
            const hasInput = inputValues[provider.key].trim().length > 0;
            return (
              <div key={provider.key} className="flex flex-col rounded-xl border border-borderc bg-bg/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-white">{provider.label}</p>
                  {entry?.configured ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Configured
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-borderc bg-bg px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                      <span className="h-1.5 w-1.5 rounded-full bg-muted/60" />
                      Not configured
                    </span>
                  )}
                </div>

                <p className="mt-1 min-h-[1rem] font-mono text-xs text-muted">
                  {entry?.configured && entry.preview ? entry.preview : ''}
                </p>
                <p className="mt-0.5 text-xs text-muted">{provider.hint}</p>

                <input
                  type={provider.secret ? 'password' : 'text'}
                  value={inputValues[provider.key]}
                  onChange={(event) =>
                    setInputValues((prev) => ({ ...prev, [provider.key]: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void handleSaveSecret(provider);
                  }}
                  placeholder={provider.placeholder}
                  disabled={busy}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={`${provider.label} ${provider.secret ? 'API key' : 'base URL'}`}
                  className="input-base mt-3 font-mono text-xs"
                />

                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveSecret(provider)}
                    disabled={!hasInput || busy}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-primary to-accent px-3 text-xs font-semibold text-white shadow shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearSecret(provider)}
                    disabled={!entry?.configured || busy}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-borderc px-3 text-xs font-medium text-text transition-colors hover:border-red-500/50 hover:bg-red-500/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* --------------------------- Custom provider --------------------------- */}
        <div className="mt-4 flex flex-col rounded-xl border border-dashed border-accent/50 bg-bg/40 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-white">Custom (OpenAI-compatible)</p>
            {secretByKey.custom_base_url?.configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Configured
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-borderc bg-bg px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-muted/60" />
                Set up
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">
            Connect any OpenAI-compatible endpoint (OpenRouter, LM Studio, vLLM, Together, local
            servers…). Supply the base URL (e.g. <span className="font-mono">https://api.example.com/v1</span>),
            an API key if required, and the model name to expose in the router.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="custom-base" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
                Base URL
              </label>
              <input
                id="custom-base"
                type="text"
                value={inputValues.custom_base_url}
                onChange={(event) => setInputValues((prev) => ({ ...prev, custom_base_url: event.target.value }))}
                onKeyDown={(event) => { if (event.key === 'Enter') void handleSaveCustom(); }}
                placeholder="https://api.example.com/v1"
                disabled={customBusy}
                autoComplete="off"
                spellCheck={false}
                className="input-base font-mono text-xs"
              />
            </div>
            <div>
              <label htmlFor="custom-key" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
                API Key (optional)
              </label>
              <input
                id="custom-key"
                type="password"
                value={inputValues.custom_api_key}
                onChange={(event) => setInputValues((prev) => ({ ...prev, custom_api_key: event.target.value }))}
                onKeyDown={(event) => { if (event.key === 'Enter') void handleSaveCustom(); }}
                placeholder="sk-..."
                disabled={customBusy}
                autoComplete="off"
                spellCheck={false}
                className="input-base font-mono text-xs"
              />
            </div>
            <div>
              <label htmlFor="custom-model" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
                Model name
              </label>
              <input
                id="custom-model"
                type="text"
                value={inputValues.custom_model_name}
                onChange={(event) => setInputValues((prev) => ({ ...prev, custom_model_name: event.target.value }))}
                onKeyDown={(event) => { if (event.key === 'Enter') void handleSaveCustom(); }}
                placeholder="gpt-4o-mini"
                disabled={customBusy}
                autoComplete="off"
                spellCheck={false}
                className="input-base font-mono text-xs"
              />
            </div>
          </div>
          <div className="mt-3">
            <button
              type="button"
              onClick={() => void handleSaveCustom()}
              disabled={customBusy || !inputValues.custom_base_url.trim()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-primary to-accent px-3 text-xs font-semibold text-white shadow shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {customBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save Custom Provider
            </button>
          </div>
        </div>
      </section>
      <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="budget-heading">
        <div className="flex items-center gap-2">
          <Wallet className="h-4 w-4 text-accent" />
          <h2 id="budget-heading" className="text-sm font-semibold text-white">
            Monthly Budget
          </h2>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          When enabled, generation requests are rejected once cumulative spend reaches the
          monthly limit.
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="flex items-center gap-3">
            <ToggleSwitch
              checked={budgets?.enabled ?? false}
              onChange={(next) => void handleToggleBudget(next)}
              disabled={budgetSaving || !budgets}
              label="Enforce monthly budget"
            />
            <div>
              <p className="text-sm font-medium text-text">Enforce budget</p>
              <p className="text-xs text-muted">
                {budgets?.enabled ? 'Active for all providers.' : 'Spend is tracked only.'}
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="budget-limit" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted">
              Limit (USD / month)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="budget-limit"
                type="number"
                min={0}
                step={0.01}
                value={budgetLimitText}
                onChange={(event) => setBudgetLimitText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void handleSaveBudget();
                }}
                disabled={budgetSaving || !budgets}
                placeholder="50"
                className="input-base w-36"
              />
              <button
                type="button"
                onClick={() => void handleSaveBudget()}
                disabled={budgetSaving || !budgets}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-primary to-accent px-4 text-sm font-semibold text-white shadow-md shadow-primary/25 transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {budgetSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------- Usage --------------------------------- */}
      <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="usage-heading">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-accent" />
          <h2 id="usage-heading" className="text-sm font-semibold text-white">
            Usage Summary
          </h2>
          {usageLoading && <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin text-muted" />}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-borderc bg-bg/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Total Tokens</p>
            <p className="mt-1.5 font-display text-2xl font-semibold text-white">
              {formatTokens(summary?.total_tokens)}
            </p>
          </div>
          <div className="rounded-xl border border-borderc bg-bg/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Total Spend</p>
            <p className="mt-1.5 font-display text-2xl font-semibold text-white">
              {formatUsd(summary?.total_cost_usd)}
            </p>
          </div>
          <div className="rounded-xl border border-borderc bg-bg/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Requests</p>
            <p className="mt-1.5 font-display text-2xl font-semibold text-white">
              {formatTokens(summary?.requests)}
            </p>
          </div>
        </div>
      </section>

      {/* ---------------------------- Recent requests --------------------------- */}
      <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="recent-usage-heading">
        <h2 id="recent-usage-heading" className="text-sm font-semibold text-white">
          Recent Requests
        </h2>
        {recentRows.length === 0 ? (
          <p className="mt-3 text-sm text-muted">
            No generation requests recorded yet.
          </p>
        ) : (
          <div className="mt-3 overflow-hidden rounded-lg border border-borderc">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-borderc bg-bg/60 text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2 font-semibold">Provider</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Model</th>
                  <th scope="col" className="px-4 py-2 text-right font-semibold">Tokens</th>
                  <th scope="col" className="px-4 py-2 text-right font-semibold">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {recentRows.map((row, index) => (
                  <tr key={index} className="hover:bg-white/5">
                    <td className="px-4 py-2 text-text">{row.provider}</td>
                    <td className="px-4 py-2 font-mono text-xs text-text">{row.model}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-text">{row.tokens}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-text">{row.cost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
