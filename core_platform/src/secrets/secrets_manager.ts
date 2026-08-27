import { OSSecretsVault } from './os_vault.js';

export const KNOWN_PROVIDER_KEYS = [
  'openai_api_key',
  'anthropic_api_key',
  'gemini_api_key',
  'ollama_base_url',
  'custom_base_url',
  'custom_api_key',
  'custom_model_name',
] as const;
export type KnownProviderKey = (typeof KNOWN_PROVIDER_KEYS)[number];

const ENV_FALLBACKS: Record<KnownProviderKey, readonly string[]> = {
  openai_api_key: ['OPENAI_API_KEY'],
  anthropic_api_key: ['ANTHROPIC_API_KEY'],
  gemini_api_key: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  ollama_base_url: ['OLLAMA_BASE_URL'],
  custom_base_url: ['CUSTOM_LLM_BASE_URL'],
  custom_api_key: ['CUSTOM_LLM_API_KEY'],
  custom_model_name: ['CUSTOM_LLM_MODEL'],
};

export interface SecretStatus {
  key: KnownProviderKey;
  configured: boolean;
  source: 'vault' | 'env' | null;
  preview: string | null;
}

function envLookup(key: KnownProviderKey): { value: string; variable: string } | null {
  for (const variable of ENV_FALLBACKS[key]) {
    const value = process.env[variable];
    if (value !== undefined && value.trim().length > 0) return { value, variable };
  }
  return null;
}

function previewValue(key: KnownProviderKey, value: string): string | null {
  if (key === 'ollama_base_url') return value;
  if (key === 'custom_base_url') return value;
  if (key === 'custom_model_name') return value;
  if (value.length < 12) return `${value.slice(0, 2)}...`;
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export class SecretsManager {
  private readonly vault: OSSecretsVault;

  constructor(vaultOrBaseDir?: OSSecretsVault | string) {
    this.vault = vaultOrBaseDir instanceof OSSecretsVault ? vaultOrBaseDir : new OSSecretsVault(vaultOrBaseDir);
  }

  setSecret(key: string, value: string): void {
    this.vault.setSecret(key, value.trim());
  }

  getSecret(key: string): string | null {
    const stored = this.vault.getSecret(key);
    if (stored !== null && stored.length > 0) return stored;
    if ((KNOWN_PROVIDER_KEYS as readonly string[]).includes(key)) {
      return envLookup(key as KnownProviderKey)?.value ?? null;
    }
    return null;
  }

  deleteSecret(key: string): boolean {
    return this.vault.deleteSecret(key);
  }

  listKeys(): string[] {
    return [...new Set([...this.vault.listKeys(), ...KNOWN_PROVIDER_KEYS])].sort();
  }

  getSecretStatus(): SecretStatus[] {
    return KNOWN_PROVIDER_KEYS.map((key) => {
      const stored = this.vault.getSecret(key);
      if (stored !== null && stored.length > 0) {
        return { key, configured: true, source: 'vault' as const, preview: previewValue(key, stored) };
      }
      const fromEnv = envLookup(key);
      if (fromEnv) {
        return { key, configured: true, source: 'env' as const, preview: previewValue(key, fromEnv.value.trim()) };
      }
      return { key, configured: false, source: null, preview: null };
    });
  }
}
