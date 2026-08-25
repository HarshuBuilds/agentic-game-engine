import type { AssetCandidate, LicensePolicy } from './types.js';

const CANONICAL_CC0 = 'CC0';
const CANONICAL_CC_BY = 'CC-BY 4.0';
const CANONICAL_CC_BY_SA = 'CC-BY-SA 4.0';
const CANONICAL_GPL = 'GPL';
const CANONICAL_MIT = 'MIT';
const CANONICAL_UNKNOWN = 'UNKNOWN';

export const DEFAULT_LICENSE_POLICY: LicensePolicy = {
  allowed: ['CC0', 'CC-BY 4.0', 'MIT', 'CC-BY-SA 4.0'],
  blocked: ['GPL'],
};

export function normalize(raw: string): string {
  const value = raw.toLowerCase().trim();
  if (value.length === 0) return CANONICAL_UNKNOWN;
  if (/(^|\b)cc0(\b|$)/.test(value) || /public\s*domain|creative\s*commons\s*zero/.test(value)) {
    return CANONICAL_CC0;
  }
  if (/gpl|general\s*public\s*license/.test(value)) return CANONICAL_GPL;
  if (/\bmit\b/.test(value)) return CANONICAL_MIT;
  const shareAlike = /share[- ]?alike|\bby-?sa\b|sa\b/.test(value);
  const attribution = /attribution|\bcc-by\b|\bby\b/.test(value);
  if (attribution && shareAlike) return CANONICAL_CC_BY_SA;
  if (attribution || /\bcc-by\b/.test(value)) return CANONICAL_CC_BY;
  return CANONICAL_UNKNOWN;
}

export function check(
  candidate: Pick<AssetCandidate, 'license_raw'>,
  policy: LicensePolicy = DEFAULT_LICENSE_POLICY,
): { compatible: boolean; type: string } {
  const type = normalize(candidate.license_raw);
  const compatible = policy.allowed.includes(type) && !policy.blocked.includes(type);
  return { compatible, type };
}

export class LicenseChecker {
  normalize(raw: string): string {
    return normalize(raw);
  }

  check(
    candidate: Pick<AssetCandidate, 'license_raw'>,
    policy: LicensePolicy = DEFAULT_LICENSE_POLICY,
  ): { compatible: boolean; type: string } {
    return check(candidate, policy);
  }
}
