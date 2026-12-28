import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertSafeExternalUrl } from '../security';

export const EXTERNAL_PROVIDER_IDS = [
  'openai',
  'anthropic',
  'openrouter',
  'ollama',
  'freellm',
  'custom_openai',
] as const;

export type ExternalProviderId = (typeof EXTERNAL_PROVIDER_IDS)[number];

export interface ExternalProviderMeta {
  id: ExternalProviderId;
  label: string;
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  defaultBaseUrl?: string;
  envApiKeyName?: string;
  envBaseUrlName?: string;
  defaultModelSuggestion: string;
}

export const EXTERNAL_PROVIDER_CATALOG: Record<ExternalProviderId, ExternalProviderMeta> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://api.openai.com/v1',
    envApiKeyName: 'OPENAI_API_KEY',
    defaultModelSuggestion: 'gpt-4o-mini',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    envApiKeyName: 'ANTHROPIC_API_KEY',
    defaultModelSuggestion: 'claude-3-5-haiku-latest',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    envApiKeyName: 'OPENROUTER_API_KEY',
    defaultModelSuggestion: 'meta-llama/llama-3.3-70b-instruct:free',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama Remoto',
    requiresApiKey: false,
    requiresBaseUrl: true,
    envBaseUrlName: 'OLLAMA_BASE_URL',
    defaultModelSuggestion: 'llama3.1',
  },
  freellm: {
    id: 'freellm',
    label: 'FreeLLM API',
    requiresApiKey: false,
    requiresBaseUrl: true,
    envApiKeyName: 'FREELLM_API_KEY',
    envBaseUrlName: 'FREELLM_BASE_URL',
    defaultModelSuggestion: 'default',
  },
  custom_openai: {
    id: 'custom_openai',
    label: 'Custom OpenAI-Compatible',
    requiresApiKey: true,
    requiresBaseUrl: true,
    envApiKeyName: 'CUSTOM_OPENAI_API_KEY',
    envBaseUrlName: 'CUSTOM_OPENAI_BASE_URL',
    defaultModelSuggestion: 'custom-model',
  },
};

const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^<.*>$/,
  /^\[.*\]$/,
  /^\$\{.*\}$/,
  /^(my|your|replace|insert|enter|put|set|add|todo|example|sample|dummy|fake|mock|test)[-_]/i,
  /(placeholder|changeme|your[_-]?api[_-]?key|my[_-]?gemini[_-]?api[_-]?key|my[_-]?app[_-]?url|sk[-_](test|fake|dummy|placeholder|example|xxx+)|dummy[_-]?key|fake[_-]?key|test[_-]?secret|replace[_-]?me)/i,
  /^(x{6,}|0{6,}|1{6,}|a{6,}|12345678\d*|abcdef123456)$/i,
  /^(none|null|undefined|empty|disabled|n\/a)$/i,
];

/**
 * Strictly rejects fictitious credentials, dummy keys, and template placeholders.
 */
export function isPlaceholderCredential(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_PATTERNS.some((rx) => rx.test(trimmed));
}

export function isValidRealApiKey(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > 512) return false;
  if (/\s/.test(trimmed)) return false;
  if (isPlaceholderCredential(trimmed)) return false;
  return true;
}

export function isValidRealHeartbeatSecret(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 512) return false;
  if (isPlaceholderCredential(trimmed)) return false;
  return true;
}

export function isValidRealOwnerEmail(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim().toLowerCase();
  if (isPlaceholderCredential(trimmed)) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return false;
  if (trimmed.endsWith('@example.com') || trimmed.endsWith('@test.com')) return false;
  return true;
}

export function validateRealProviderBaseUrl(
  raw: string | undefined | null
): { ok: true; url: string } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'string') {
    return { ok: false, reason: 'URL base do provedor ausente.' };
  }
  const trimmed = raw.trim();
  if (isPlaceholderCredential(trimmed) || /example\.(com|org|net)/i.test(trimmed)) {
    return { ok: false, reason: 'Placeholders ou URLs fictícias não são aceitos como endpoint.' };
  }
  const safe = assertSafeExternalUrl(trimmed);
  if (!safe.ok) return { ok: false, reason: safe.reason };
  return { ok: true, url: safe.url.toString().replace(/\/$/, '') };
}

export function maskCredentialHint(secret: string | undefined): string | undefined {
  if (!secret) return undefined;
  const trimmed = secret.trim();
  if (trimmed.length < 8) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

export function isExternalProviderId(value: string): value is ExternalProviderId {
  return (EXTERNAL_PROVIDER_IDS as readonly string[]).includes(value);
}

export interface RequiredEnvDiagnostic {
  ownerEmail: {
    required: true;
    configuredInEnv: boolean;
    activeEmail: string;
    valid: boolean;
  };
  heartbeatSecret: {
    required: true;
    configured: boolean;
    valid: boolean;
    message: string;
  };
  geminiNative: {
    defaultProvider: true;
    configured: boolean;
    source: 'native_aistudio' | 'unconfigured';
  };
}

/**
 * Evaluates ONLY the required application variables (EPOCH_OWNER_EMAIL, EPOCH_HEARTBEAT_SECRET)
 * plus the native Google AI Studio Gemini runtime integration.
 * Missing optional external provider credentials NEVER fail startup.
 */
export function evaluateEnvironmentDiagnostics(
  env: Record<string, string | undefined> = process.env
): RequiredEnvDiagnostic {
  const rawOwner = env.EPOCH_OWNER_EMAIL;
  const ownerConfiguredInEnv = isValidRealOwnerEmail(rawOwner);
  const activeEmail = ownerConfiguredInEnv
    ? rawOwner!.trim().toLowerCase()
    : '';

  const heartbeatValid = isValidRealHeartbeatSecret(env.EPOCH_HEARTBEAT_SECRET);
  const geminiConfigured = isValidRealApiKey(env.GEMINI_API_KEY);

  return {
    ownerEmail: {
      required: true,
      configuredInEnv: ownerConfiguredInEnv,
      activeEmail,
      valid: isValidRealOwnerEmail(activeEmail),
    },
    heartbeatSecret: {
      required: true,
      configured: heartbeatValid,
      valid: heartbeatValid,
      message: heartbeatValid
        ? 'Configurado e validado no servidor.'
        : 'Defina EPOCH_HEARTBEAT_SECRET (>= 16 caracteres reais) nas variáveis do servidor para habilitar o cron do Google Apps Script.',
    },
    geminiNative: {
      defaultProvider: true,
      configured: geminiConfigured,
      source: geminiConfigured ? 'native_aistudio' : 'unconfigured',
    },
  };
}

interface StoredVaultEntry {
  apiKey?: string;
  baseUrl?: string;
  updatedAt: string;
}

interface EncryptedVaultFile {
  version: 1 | 2;
  salt?: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface ProviderRuntimeStatus {
  id: string;
  label: string;
  configured: boolean;
  enabled: boolean;
  source: 'native_aistudio' | 'backend_vault' | 'server_env' | 'unconfigured';
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  maskedKeyHint?: string;
  baseUrlHost?: string;
  defaultModelSuggestion?: string;
  updatedAt?: string;
}

export interface ResolvedExternalCredential {
  configured: boolean;
  source: 'backend_vault' | 'server_env' | 'unconfigured';
  apiKey?: string;
  baseUrl?: string;
}

/**
 * Server-only AES-256-GCM encrypted vault for optional external AI provider credentials.
 * - Never exposes raw secrets to the browser.
 * - Never writes secrets to Firestore or localStorage.
 * - Rejects placeholders and fictitious keys.
 */
export class ProviderCredentialVault {
  private readonly vaultDir: string;
  private readonly vaultFile: string;
  private readonly keyFile: string;
  private readonly saltFile: string;
  private cache: Partial<Record<ExternalProviderId, StoredVaultEntry>> | null = null;
  private cachedKey: { source: string; key: Buffer } | null = null;

  constructor(vaultDir = path.resolve(process.cwd(), '.epoch-vault')) {
    this.vaultDir = vaultDir;
    this.vaultFile = path.join(vaultDir, 'providers.enc.json');
    this.keyFile = path.join(vaultDir, '.master.key');
    this.saltFile = path.join(vaultDir, '.vault.salt');
  }

  private ensureDir() {
    if (!fs.existsSync(this.vaultDir)) {
      fs.mkdirSync(this.vaultDir, { recursive: true, mode: 0o700 });
    }
  }

  private getOrCreateSalt(): Buffer {
    this.ensureDir();
    if (fs.existsSync(this.saltFile)) {
      const hex = fs.readFileSync(this.saltFile, 'utf8').trim();
      if (/^[0-9a-f]{32,128}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
    const salt = crypto.randomBytes(16);
    fs.writeFileSync(this.saltFile, salt.toString('hex'), { mode: 0o600 });
    return salt;
  }

  private getEncryptionKey(saltOverride?: Buffer): Buffer {
    const vaultMaster = process.env.EPOCH_VAULT_MASTER_KEY;
    if (isValidRealHeartbeatSecret(vaultMaster)) {
      const salt = saltOverride || this.getOrCreateSalt();
      const cacheTag = `env:${vaultMaster!.trim()}:${salt.toString('hex')}`;
      if (this.cachedKey?.source === cacheTag) return this.cachedKey.key;
      const derived = crypto.scryptSync(vaultMaster!.trim(), salt, 32);
      this.cachedKey = { source: cacheTag, key: derived };
      return derived;
    }
    this.ensureDir();
    if (fs.existsSync(this.keyFile)) {
      const hex = fs.readFileSync(this.keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        const cacheTag = `file:${hex}`;
        if (this.cachedKey?.source === cacheTag) return this.cachedKey.key;
        const buf = Buffer.from(hex, 'hex');
        this.cachedKey = { source: cacheTag, key: buf };
        return buf;
      }
    }
    const generated = crypto.randomBytes(32);
    const tmpKey = `${this.keyFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmpKey, generated.toString('hex'), { mode: 0o600 });
    fs.renameSync(tmpKey, this.keyFile);
    this.cachedKey = { source: `file:${generated.toString('hex')}`, key: generated };
    return generated;
  }

  private tryDecryptVault(raw: EncryptedVaultFile, key: Buffer, useAad: boolean): Partial<Record<ExternalProviderId, StoredVaultEntry>> | null {
    try {
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(raw.iv, 'base64')
      );
      if (useAad) {
        decipher.setAAD(Buffer.from('epoch-vault-v2', 'utf8'));
      }
      decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(raw.ciphertext, 'base64')),
        decipher.final(),
      ]).toString('utf8');
      const parsed = JSON.parse(plaintext) as Partial<Record<ExternalProviderId, StoredVaultEntry>>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return null;
    }
  }

  private loadAll(): Partial<Record<ExternalProviderId, StoredVaultEntry>> {
    if (this.cache) return this.cache;
    if (!fs.existsSync(this.vaultFile)) {
      this.cache = {};
      return this.cache;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.vaultFile, 'utf8')) as EncryptedVaultFile;
      if ((raw.version !== 1 && raw.version !== 2) || !raw.iv || !raw.tag || !raw.ciphertext) {
        this.cache = {};
        return this.cache;
      }
      const salt = raw.salt && /^[0-9a-f]{32,128}$/i.test(raw.salt)
        ? Buffer.from(raw.salt, 'hex')
        : undefined;
      const primaryKey = this.getEncryptionKey(salt);
      const decrypted = this.tryDecryptVault(raw, primaryKey, raw.version === 2);
      if (decrypted) {
        this.cache = decrypted;
        return this.cache;
      }

      // One-time seamless migration from legacy v1 vault keyed with EPOCH_HEARTBEAT_SECRET
      if (raw.version === 1 && isValidRealHeartbeatSecret(process.env.EPOCH_HEARTBEAT_SECRET)) {
        const legacyKey = crypto.scryptSync(
          process.env.EPOCH_HEARTBEAT_SECRET!.trim(),
          'epoch-provider-vault-v1',
          32
        );
        const migrated = this.tryDecryptVault(raw, legacyKey, false);
        if (migrated) {
          this.persistAll(migrated);
          return migrated;
        }
      }

      // Decryption failed (key rotated or corrupted): keep cache empty without overwriting file silently
      this.cache = {};
      return this.cache;
    } catch {
      this.cache = {};
      return this.cache;
    }
  }

  private persistAll(entries: Partial<Record<ExternalProviderId, StoredVaultEntry>>) {
    this.ensureDir();
    const salt = this.getOrCreateSalt();
    const key = this.getEncryptionKey(salt);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('epoch-vault-v2', 'utf8'));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(entries), 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const payload: EncryptedVaultFile = {
      version: 2,
      salt: salt.toString('hex'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
    const tmpFile = `${this.vaultFile}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmpFile, this.vaultFile);
    this.cache = entries;
  }

  setCredential(
    providerId: string,
    input: { apiKey?: string; baseUrl?: string; clearApiKey?: boolean; clearBaseUrl?: boolean }
  ): { ok: true; status: ProviderRuntimeStatus } | { ok: false; error: string } {
    if (providerId === 'gemini') {
      return {
        ok: false,
        error:
          'Google Gemini utiliza exclusivamente a integração nativa do Google AI Studio e não deve ser configurado manualmente.',
      };
    }
    if (!isExternalProviderId(providerId)) {
      return { ok: false, error: `Provedor '${providerId}' não reconhecido.` };
    }

    const meta = EXTERNAL_PROVIDER_CATALOG[providerId];
    const existing = this.loadAll()[providerId];

    let nextApiKey = existing?.apiKey;
    if (input.clearApiKey) {
      nextApiKey = undefined;
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
      if (!isValidRealApiKey(input.apiKey)) {
        return {
          ok: false,
          error:
            'Credencial inválida ou placeholder detectado. Informe uma chave real válida (mínimo 8 caracteres, sem espaços ou valores fictícios).',
        };
      }
      nextApiKey = input.apiKey.trim();
    }

    let nextBaseUrl = existing?.baseUrl;
    if (input.clearBaseUrl) {
      nextBaseUrl = undefined;
    } else if (typeof input.baseUrl === 'string' && input.baseUrl.trim().length > 0) {
      const checkedUrl = validateRealProviderBaseUrl(input.baseUrl);
      if (!checkedUrl.ok) {
        return { ok: false, error: checkedUrl.reason };
      }
      nextBaseUrl = checkedUrl.url;
    }

    if (meta.requiresApiKey && !nextApiKey) {
      return {
        ok: false,
        error: `O provedor ${meta.label} requer uma chave de API real válida.`,
      };
    }
    if (meta.requiresBaseUrl && !nextBaseUrl) {
      return {
        ok: false,
        error: `O provedor ${meta.label} requer uma URL base HTTPS válida.`,
      };
    }

    const all = { ...this.loadAll() };
    all[providerId] = {
      apiKey: nextApiKey,
      baseUrl: nextBaseUrl,
      updatedAt: new Date().toISOString(),
    };
    this.persistAll(all);

    return { ok: true, status: this.getProviderStatus(providerId) };
  }

  removeCredential(providerId: string): { ok: true } | { ok: false; error: string } {
    if (!isExternalProviderId(providerId)) {
      return { ok: false, error: `Provedor '${providerId}' não reconhecido.` };
    }
    const all = { ...this.loadAll() };
    delete all[providerId];
    this.persistAll(all);
    return { ok: true };
  }

  resolveCredential(
    providerId: ExternalProviderId,
    env: Record<string, string | undefined> = process.env
  ): ResolvedExternalCredential {
    const meta = EXTERNAL_PROVIDER_CATALOG[providerId];
    const vaultEntry = this.loadAll()[providerId];

    // 1. Check backend encrypted vault first
    if (vaultEntry) {
      const validKey = vaultEntry.apiKey && isValidRealApiKey(vaultEntry.apiKey)
        ? vaultEntry.apiKey
        : undefined;
      const validUrlCheck = vaultEntry.baseUrl
        ? validateRealProviderBaseUrl(vaultEntry.baseUrl)
        : null;
      const validUrl = validUrlCheck && validUrlCheck.ok ? validUrlCheck.url : meta.defaultBaseUrl;

      const hasReqKey = !meta.requiresApiKey || Boolean(validKey);
      const hasReqUrl = !meta.requiresBaseUrl || Boolean(validUrlCheck && validUrlCheck.ok);
      if (hasReqKey && hasReqUrl) {
        return {
          configured: true,
          source: 'backend_vault',
          apiKey: validKey,
          baseUrl: validUrl,
        };
      }
    }

    // 2. Fallback to optional server environment variables (only if real non-placeholder values)
    const rawEnvKey =
      providerId === 'freellm'
        ? env.FREELLM_API_KEY || env.FREELM_API_KEY
        : meta.envApiKeyName
          ? env[meta.envApiKeyName]
          : undefined;
    const envKey = isValidRealApiKey(rawEnvKey) ? rawEnvKey!.trim() : undefined;

    const rawEnvUrl =
      providerId === 'freellm'
        ? env.FREELLM_BASE_URL || env.FREELM_BASE_URL
        : meta.envBaseUrlName
          ? env[meta.envBaseUrlName]
          : undefined;
    const envUrlCheck = rawEnvUrl ? validateRealProviderBaseUrl(rawEnvUrl) : null;
    const envUrl = envUrlCheck && envUrlCheck.ok ? envUrlCheck.url : meta.defaultBaseUrl;

    const hasReqEnvKey = !meta.requiresApiKey || Boolean(envKey);
    const hasReqEnvUrl = !meta.requiresBaseUrl || Boolean(envUrlCheck && envUrlCheck.ok);

    if (hasReqEnvKey && hasReqEnvUrl && (envKey || (envUrlCheck && envUrlCheck.ok))) {
      return {
        configured: true,
        source: 'server_env',
        apiKey: envKey,
        baseUrl: envUrl,
      };
    }

    return {
      configured: false,
      source: 'unconfigured',
    };
  }

  getProviderStatus(
    providerId: ExternalProviderId,
    env: Record<string, string | undefined> = process.env
  ): ProviderRuntimeStatus {
    const meta = EXTERNAL_PROVIDER_CATALOG[providerId];
    const resolved = this.resolveCredential(providerId, env);
    const vaultEntry = this.loadAll()[providerId];
    let baseUrlHost: string | undefined;
    if (resolved.baseUrl) {
      try {
        baseUrlHost = new URL(resolved.baseUrl).host;
      } catch {
        baseUrlHost = undefined;
      }
    }
    return {
      id: providerId,
      label: meta.label,
      configured: resolved.configured,
      enabled: resolved.configured,
      source: resolved.source,
      requiresApiKey: meta.requiresApiKey,
      requiresBaseUrl: meta.requiresBaseUrl,
      maskedKeyHint: resolved.apiKey ? maskCredentialHint(resolved.apiKey) : undefined,
      baseUrlHost: resolved.configured ? baseUrlHost : undefined,
      defaultModelSuggestion: meta.defaultModelSuggestion,
      updatedAt: resolved.source === 'backend_vault' ? vaultEntry?.updatedAt : undefined,
    };
  }
}

export const sharedProviderVault = new ProviderCredentialVault();
