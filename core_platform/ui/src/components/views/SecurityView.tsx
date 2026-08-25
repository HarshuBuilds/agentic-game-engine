import { useEffect, useState } from 'react';
import { History, Loader2, Shield } from 'lucide-react';
import { desktopApi } from '../../api/desktop_api';
import type {
  AuditEntry,
  SecurityMode,
  SecurityPolicy,
} from '../../types';
import { useToast } from '../common/Toasts';
import ToggleSwitch from '../common/ToggleSwitch';

const MODE_OPTIONS: Array<{ id: SecurityMode; name: string; description: string }> = [
  {
    id: 'assisted',
    name: 'Assisted',
    description:
      'Every consequential action requires explicit confirmation before it runs. Best while learning the platform.',
  },
  {
    id: 'balanced',
    name: 'Balanced',
    description:
      'Routine actions run automatically; risky or critical operations escalate for your review.',
  },
  {
    id: 'autonomous',
    name: 'Autonomous',
    description:
      'Agents plan and execute end to end. Budget and safety guardrails remain the only brakes.',
  },
];

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function formatTimestamp(ts?: string | null): string {
  if (!ts) return '--';
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? ts : date.toLocaleString();
}

function truncatePayload(payload: unknown, max = 160): string {
  if (payload === undefined || payload === null) return '';
  let text: string;
  if (typeof payload === 'string') {
    text = payload;
  } else {
    try {
      text = JSON.stringify(payload) ?? '';
    } catch {
      text = String(payload);
    }
  }
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

export default function SecurityView() {
  const { push } = useToast();

  const [loading, setLoading] = useState(true);
  const [policy, setPolicy] = useState<SecurityPolicy | null>(null);
  const [savingMode, setSavingMode] = useState<SecurityMode | null>(null);
  const [privacy, setPrivacy] = useState(false);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [entries, setEntries] = useState<AuditEntry[]>([]);

  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        const p = await desktopApi.getSecurityPolicy();
        if (!cancelled) setPolicy(p);
      } catch (err: unknown) {
        if (!cancelled) push(errorMessage(err, 'Failed to load the security policy.'), 'error');
      }

      try {
        const secrets = await desktopApi.getSecretsStatus();
        if (!cancelled) setPrivacy(Boolean(secrets.privacy));
      } catch {
        // Privacy state stays at the default when unavailable.
      }

      try {
        const audit = await desktopApi.getAuditLog();
        if (!cancelled) setEntries(audit.entries ?? []);
      } catch (err: unknown) {
        if (!cancelled) push(errorMessage(err, 'Failed to load the audit log.'), 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [push]);

  const chooseMode = async (mode: SecurityMode) => {
    if (!policy || savingMode || policy.mode === mode) return;
    const previous = policy;
    setPolicy({ ...policy, mode });
    setSavingMode(mode);
    try {
      await desktopApi.setSecurityMode(mode);
      const label = MODE_OPTIONS.find((option) => option.id === mode)?.name ?? mode;
      push(`Autonomy mode set to ${label}.`, 'success');
    } catch (err: unknown) {
      setPolicy(previous);
      push(errorMessage(err, 'Failed to change the autonomy mode.'), 'error');
    } finally {
      setSavingMode(null);
    }
  };

  const togglePrivacy = async (next: boolean) => {
    if (privacyBusy) return;
    setPrivacyBusy(true);
    const previous = privacy;
    setPrivacy(next);
    try {
      const res = await desktopApi.setPrivacy(next);
      setPrivacy(Boolean(res.privacy));
      push(res.privacy ? 'Privacy mode enabled.' : 'Privacy mode disabled.', 'success');
    } catch (err: unknown) {
      setPrivacy(previous);
      push(errorMessage(err, 'Failed to update privacy mode.'), 'error');
    } finally {
      setPrivacyBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-borderc px-6 py-5">
        <h1 className="text-lg font-semibold text-white">Security</h1>
        <p className="mt-0.5 text-sm text-muted">
          Control agent autonomy, privacy handling and review the audit trail.
        </p>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex h-40 items-center justify-center text-muted">
            <Loader2 className="mr-3 h-5 w-5 animate-spin" />
            <span className="text-sm">Loading security settings...</span>
          </div>
        ) : (
          <div className="max-w-3xl space-y-5">
            {/* ---------------------------- Autonomy mode ---------------------------- */}
            <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="autonomy-heading">
              <h2 id="autonomy-heading" className="text-sm font-semibold text-white">
                Autonomy Mode
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Defines how much freedom agents have before asking for approval.
              </p>

              <div role="radiogroup" aria-label="Autonomy mode" className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {MODE_OPTIONS.map((option) => {
                  const active = policy?.mode === option.id;
                  const pending = savingMode === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={savingMode !== null}
                      onClick={() => void chooseMode(option.id)}
                      className={`relative rounded-xl border p-4 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-wait ${
                        active
                          ? 'border-accent/60 bg-accent/10 ring-1 ring-inset ring-accent/40'
                          : 'border-borderc bg-bg/60 hover:border-primary/50 hover:bg-white/5'
                      }`}
                    >
                      <span
                        className={`absolute right-3 top-3 inline-block h-2.5 w-2.5 rounded-full border ${
                          active ? 'border-accent bg-accent' : 'border-muted/60'
                        }`}
                      />
                      <p className={`text-sm font-semibold ${active ? 'text-white' : 'text-text'}`}>
                        {pending && <Loader2 className="mr-1.5 inline h-3 w-3 animate-spin" />}
                        {option.name}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-muted">{option.description}</p>
                    </button>
                  );
                })}
              </div>

              {policy && (policy.criticalFiles.length > 0 || policy.unsafePatterns.length > 0) && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-borderc bg-bg px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                    {policy.criticalFiles.length} critical files guarded
                  </span>
                  <span className="rounded-full border border-borderc bg-bg px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                    {policy.unsafePatterns.length} unsafe patterns blocked
                  </span>
                </div>
              )}
            </section>

            {/* ------------------------------ Privacy -------------------------------- */}
            <section className="flex items-center justify-between gap-4 rounded-xl border border-borderc bg-surface p-6" aria-labelledby="privacy-heading">
              <div className="flex items-start gap-3">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    privacy ? 'bg-emerald-500/15 text-emerald-300' : 'bg-bg text-muted'
                  }`}
                >
                  <Shield className={`h-4 w-4 ${privacy ? 'drop-shadow-[0_0_6px_rgba(16,185,129,0.6)]' : ''}`} />
                </div>
                <div>
                  <h2 id="privacy-heading" className="text-sm font-semibold text-white">
                    Privacy Mode
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    When enabled, prompts, code and telemetry are kept local and never sent to
                    cloud providers without approval.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={privacy}
                onChange={(next) => void togglePrivacy(next)}
                disabled={privacyBusy}
                label="Privacy mode"
              />
            </section>

            {/* ----------------------------- Audit log ------------------------------- */}
            <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="audit-heading">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-accent" />
                  <h2 id="audit-heading" className="text-sm font-semibold text-white">
                    Audit Log
                  </h2>
                </div>
                <span className="rounded-full border border-borderc bg-bg px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                  {entries.length} entries
                </span>
              </div>

              {entries.length === 0 ? (
                <p className="mt-3 text-sm text-muted">No audited events recorded yet.</p>
              ) : (
                <ul className="mt-3 max-h-80 divide-y divide-borderc overflow-y-auto pr-1">
                  {entries.map((entry, index) => {
                    const payloadText = truncatePayload(entry.payload);
                    return (
                      <li key={index} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                        <span className="w-36 shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">
                          {formatTimestamp(entry.ts)}
                        </span>
                        <span className="shrink-0 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary">
                          {entry.event ?? 'event'}
                        </span>
                        {payloadText && (
                          <span className="min-w-0 break-all font-mono text-xs leading-relaxed text-muted">
                            {payloadText}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
