import { useEffect, useState } from 'react';
import { FolderTree, Loader2 } from 'lucide-react';
import { desktopApi } from '../../api/desktop_api';
import type { Preferences } from '../../types';
import { useToast } from '../common/Toasts';
import ToggleSwitch from '../common/ToggleSwitch';
import ProviderSettings from '../settings/ProviderSettings';

type SettingsTab = 'general' | 'appearance' | 'llm';

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'llm', label: 'LLM' },
];

const THEME_KEY = 'age.ui.theme';

const THEME_OPTIONS = ['dark', 'light', 'system'] as const;
type ThemeOption = (typeof THEME_OPTIONS)[number];
function isThemeOption(value: string): value is ThemeOption {
  return (THEME_OPTIONS as readonly string[]).includes(value);
}

export default function SettingsView() {
  const { push } = useToast();
  const [tab, setTab] = useState<SettingsTab>('general');

  // General tab state
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsSaving, setPrefsSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    desktopApi
      .getPreferences()
      .then((res) => {
        if (!cancelled) setPrefs(res.preferences);
      })
      .catch((err: unknown) => {
        if (!cancelled)
          push(err instanceof Error ? err.message : 'Failed to load preferences.', 'error');
      })
      .finally(() => {
        if (!cancelled) setPrefsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [push]);

  const savePreferences = async (patch: Partial<Preferences>) => {
    setPrefsSaving(true);
    try {
      const res = await desktopApi.updatePreferences(patch);
      setPrefs(res.preferences);
      push('Preferences saved.', 'success');
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Failed to save preferences.', 'error');
    } finally {
      setPrefsSaving(false);
    }
  };

  const handleBrowsePath = async () => {
    try {
      const res = await desktopApi.browseFolder();
      if (res.path && prefs && res.path !== prefs.default_project_path) {
        void savePreferences({ default_project_path: res.path });
      }
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Could not open the folder picker.', 'error');
    }
  };

  // Appearance tab state
  const [theme, setTheme] = useState<ThemeOption>(() => {
    try {
      const stored = window.localStorage.getItem(THEME_KEY);
      return isThemeOption(stored ?? '') ? (stored as ThemeOption) : 'dark';
    } catch {
      return 'dark';
    }
  });

  const handleThemeChange = (next: ThemeOption) => {
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      /* storage unavailable */
    }
    push(`Theme set to "${next}" (stored locally).`, 'success');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-borderc px-6 py-5">
        <h1 className="text-lg font-semibold text-white">Settings</h1>
        <p className="mt-0.5 text-sm text-muted">Configure the launcher, appearance and providers.</p>

        <div role="tablist" aria-label="Settings sections" className="mt-4 flex items-center gap-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
                tab === t.id
                  ? 'bg-primary/15 text-white ring-1 ring-inset ring-primary/30'
                  : 'text-muted hover:bg-white/5 hover:text-text'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-3xl space-y-5">
          {/* ------------------------------ General ------------------------------ */}
          {tab === 'general' && (
            <>
              {prefsLoading || !prefs ? (
                <div className="flex h-40 items-center justify-center text-muted">
                  <Loader2 className="mr-3 h-5 w-5 animate-spin" />
                  <span className="text-sm">Loading preferences...</span>
                </div>
              ) : (
                <>
                  <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="general-paths-heading">
                    <h2 id="general-paths-heading" className="text-sm font-semibold text-white">
                      Default Project Path
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      New projects are suggested under this folder when you browse for a location.
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      <input
                        type="text"
                        value={prefs.default_project_path}
                        onChange={(event) =>
                          setPrefs({ ...prefs, default_project_path: event.target.value })
                        }
                        onBlur={() => {
                          if (prefs.default_project_path.trim()) {
                            void savePreferences({
                              default_project_path: prefs.default_project_path,
                            });
                          }
                        }}
                        disabled={prefsSaving}
                        className="input-base flex-1"
                        aria-label="Default project path"
                      />
                      <button
                        type="button"
                        onClick={() => void handleBrowsePath()}
                        disabled={prefsSaving}
                        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-borderc px-3 text-sm font-medium text-text transition-colors hover:border-primary/50 hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <FolderTree className="h-4 w-4" />
                        Browse
                      </button>
                    </div>
                  </section>

                  <section className="flex items-center justify-between gap-4 rounded-xl border border-borderc bg-surface p-6" aria-labelledby="general-autosave-heading">
                    <div>
                      <h2 id="general-autosave-heading" className="text-sm font-semibold text-white">
                        Auto Save
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        Periodically persist scene and agent changes while the editor bridge is
                        active.
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={prefs.auto_save}
                      onChange={(next) => void savePreferences({ auto_save: next })}
                      label="Auto save"
                    />
                  </section>
                </>
              )}
            </>
          )}

          {/* ----------------------------- Appearance ---------------------------- */}
          {tab === 'appearance' && (
            <section className="rounded-xl border border-borderc bg-surface p-6" aria-labelledby="appearance-theme-heading">
              <h2 id="appearance-theme-heading" className="text-sm font-semibold text-white">
                Theme
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Stored locally in this launcher. Light and system themes receive full styling in a
                later wave.
              </p>
              <div role="radiogroup" aria-label="Theme" className="mt-3 inline-flex overflow-hidden rounded-lg border border-borderc">
                {THEME_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => handleThemeChange(option)}
                    aria-checked={theme === option}
                    role="radio"
                    className={`px-4 py-2 text-sm font-medium capitalize transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 ${
                      theme === option
                        ? 'bg-primary/20 text-white'
                        : 'text-muted hover:bg-white/5 hover:text-text'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* -------------------------------- LLM -------------------------------- */}
          {tab === 'llm' && <ProviderSettings />}
        </div>
      </div>
    </div>
  );
}
