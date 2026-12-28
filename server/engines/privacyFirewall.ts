import type {
  ActionPreviewPayload,
  PermissionRecord,
  PolicyRecord,
  PrivacyClassification,
  RiskLevel,
  StateSnapshotRecord,
} from '../../src/types/epoch';
import {
  evaluateToolPermission,
  type PermissionEvaluationResult,
  type ToolAccessContext,
} from './permissionEngine';

export const PRIVACY_TIER_RANK: Record<PrivacyClassification, number> = {
  public: 0,
  internal: 1,
  personal: 2,
  sensitive: 3,
  confidential: 4,
  secret: 5,
};

export interface DataClassificationResult {
  classification: PrivacyClassification;
  reasons: string[];
  detectedSecretTypes: string[];
}

const SECRET_PATTERNS: Array<{ type: string; regex: RegExp }> = [
  { type: 'private_key_block', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi },
  { type: 'openai_or_anthropic_key', regex: /\b(?:sk-ant-[a-zA-Z0-9_-]{12,}|sk-or-v1-[a-zA-Z0-9_-]{12,}|sk-proj-[a-zA-Z0-9_-]{16,}|sk-[a-zA-Z0-9_-]{16,})\b/g },
  { type: 'google_api_key', regex: /\bAIza[0-9A-Za-z\-_]{20,}\b/g },
  { type: 'google_oauth_token', regex: /\bya29\.[0-9A-Za-z\-_]{20,}\b/g },
  { type: 'github_token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g },
  { type: 'github_pat', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { type: 'slack_token', regex: /\bxox[baprs]-[0-9A-Za-z\-]{10,}\b/g },
  { type: 'sendgrid_key', regex: /\bSG\.[0-9A-Za-z\-_]{16,}\.[0-9A-Za-z\-_]{16,}\b/g },
  { type: 'aws_access_key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'jwt_token', regex: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{10,}\b/g },
  { type: 'bearer_credential', regex: /\bBearer\s+[A-Za-z0-9\-._~+/]{20,}=*/gi },
  { type: 'inline_secret_assignment', regex: /\b(?:api[_-]?key|secret[_-]?key|password|passwd|senha|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*[:=]\s*["']?[^\s"',;]{8,}["']?/gi },
];

function isValidLuhn(digits: string): boolean {
  const clean = digits.replace(/\D/g, '');
  if (clean.length < 13 || clean.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = clean.length - 1; i >= 0; i -= 1) {
    let n = Number(clean[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

const CONFIDENTIAL_PATTERNS: Array<{ reason: string; regex: RegExp; validate?: (match: string) => boolean }> = [
  { reason: 'CPF ou identificador fiscal', regex: /\b(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})\b/g },
  { reason: 'CNPJ', regex: /\b(?:\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{14})\b/g },
  { reason: 'Número de cartão de pagamento', regex: /\b(?:\d{4}[-\s]?){3}\d{4}\b/g, validate: isValidLuhn },
  { reason: 'Dados bancários / conta financeira', regex: /\b(?:ag[êe]ncia\s+\d{3,5}|conta\s+corrente\s+\d{4,}|chave\s+pix|iban\s+[A-Z]{2}\d{2})\b/gi },
  { reason: 'Conteúdo marcado como confidencial / contrato sigiloso', regex: /\b(?:estritamente confidencial|sigilo contratual|nda\b|segredo comercial|balan[çc]o financeiro)\b/gi },
];

const SENSITIVE_PATTERNS: Array<{ reason: string; regex: RegExp }> = [
  { reason: 'Informação médica ou de saúde', regex: /\b(?:diagn[óo]stico|exame m[ée]dico|receita m[ée]dica|prontu[áa]rio|cid-10|medica[çc][ãa]o|alergia grave|tratamento m[ée]dico)\b/gi },
  { reason: 'Informação jurídica ou processual', regex: /\b(?:processo judicial|intima[çc][ãa]o|advogado|senten[çc]a judicial|boletim de ocorr[êe]ncia)\b/gi },
  { reason: 'Informação biométrica ou documento civil', regex: /\b(?:passaporte|rg\s*\d{2}\.?\d{3}\.?\d{3}|cnh\s*\d{9,11}|biometria)\b/gi },
];

const PERSONAL_PATTERNS: Array<{ reason: string; regex: RegExp }> = [
  { reason: 'Endereço de e-mail pessoal', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { reason: 'Número de telefone', regex: /(?:\+?55\s?)?(?:\(\d{2}\)\s?|\b\d{2}\s?)(?:9\d{4}|\d{4})[-\s]?\d{4}\b/g },
  { reason: 'Endereço residencial / CEP', regex: /\b(?:cep\s*:?\s*\d{5}-?\d{3}|(?:rua|av\.?|avenida|alameda|travessa)\s+[A-Za-zÀ-ÿ0-9]{2,30}(?:\s+[A-Za-zÀ-ÿ0-9]{1,20}){0,5},?\s*n?[º°]?\s*\d{1,5})\b/gi },
];

const INTERNAL_PATTERNS: Array<{ reason: string; regex: RegExp }> = [
  { reason: 'Referência operacional interna do EPOCH', regex: /\b(?:firestore|agents\.md|opencode\.json|heartbeat|workspace|skill\.md|mem[óo]ria interna|tarefa persistente)\b/gi },
];

function resetRegex(rx: RegExp): RegExp {
  rx.lastIndex = 0;
  return rx;
}

/**
 * 6-Tier Data Classification Engine (Section 20):
 * public < internal < personal < sensitive < confidential < secret
 */
export function classifyDataSensitivity(text: string): DataClassificationResult {
  const input = String(text || '');
  const reasons: string[] = [];
  const detectedSecretTypes: string[] = [];
  let highest: PrivacyClassification = 'public';

  const upgrade = (tier: PrivacyClassification) => {
    if (PRIVACY_TIER_RANK[tier] > PRIVACY_TIER_RANK[highest]) {
      highest = tier;
    }
  };

  for (const pat of SECRET_PATTERNS) {
    if (resetRegex(pat.regex).test(input)) {
      detectedSecretTypes.push(pat.type);
      reasons.push(`Segredo ou credencial detectada (${pat.type})`);
      upgrade('secret');
    }
  }

  for (const pat of CONFIDENTIAL_PATTERNS) {
    resetRegex(pat.regex);
    const matches = input.match(pat.regex);
    if (matches && matches.some((m) => (pat.validate ? pat.validate(m) : true))) {
      reasons.push(pat.reason);
      upgrade('confidential');
    }
  }

  for (const pat of SENSITIVE_PATTERNS) {
    if (resetRegex(pat.regex).test(input)) {
      reasons.push(pat.reason);
      upgrade('sensitive');
    }
  }

  for (const pat of PERSONAL_PATTERNS) {
    if (resetRegex(pat.regex).test(input)) {
      reasons.push(pat.reason);
      upgrade('personal');
    }
  }

  for (const pat of INTERNAL_PATTERNS) {
    if (resetRegex(pat.regex).test(input)) {
      reasons.push(pat.reason);
      upgrade('internal');
    }
  }

  if (reasons.length === 0) {
    reasons.push('Nenhum marcador sensível, pessoal ou credencial identificado.');
  }

  return {
    classification: highest,
    reasons: Array.from(new Set(reasons)),
    detectedSecretTypes: Array.from(new Set(detectedSecretTypes)),
  };
}

/**
 * Guarantees secrets/credentials are NEVER sent to any LLM, external tool, MCP, or skill.
 */
export function sanitizeForModelOrExternal(text: string): {
  sanitizedText: string;
  redactedCount: number;
  detectedSecrets: string[];
  classification: PrivacyClassification;
} {
  let sanitized = String(text || '');
  let redactedCount = 0;
  const detectedSecrets: string[] = [];
  const beforeClass = classifyDataSensitivity(sanitized);

  for (const pat of SECRET_PATTERNS) {
    resetRegex(pat.regex);
    sanitized = sanitized.replace(pat.regex, () => {
      redactedCount += 1;
      if (!detectedSecrets.includes(pat.type)) {
        detectedSecrets.push(pat.type);
      }
      return `[REDACTED_SECRET:${pat.type.toUpperCase()}]`;
    });
  }

  return {
    sanitizedText: sanitized,
    redactedCount,
    detectedSecrets,
    classification: beforeClass.classification,
  };
}

export interface PrivacyFirewallCheckInput {
  content: string;
  origin: string;
  purpose: string;
  destination: string;
  destinationType: 'internal_epoch' | 'native_gemini' | 'external_provider' | 'external_tool' | 'mcp' | 'google_workspace';
  providerAllowsSensitiveData?: boolean;
  policies?: PolicyRecord[];
}

export interface PrivacyFirewallDecision {
  allowed: boolean;
  action: 'allow' | 'redact_and_allow' | 'require_approval' | 'block';
  classification: PrivacyClassification;
  reasons: string[];
  sanitizedPreview?: string;
  blockedByRule?: string;
}

/**
 * Privacy Firewall (Section 20):
 * Evaluates data flow before transmission to LLMs, tools, MCPs, or external destinations.
 */
export function evaluatePrivacyFirewall(
  input: PrivacyFirewallCheckInput
): PrivacyFirewallDecision {
  const analysis = classifyDataSensitivity(input.content);
  const sanitized = sanitizeForModelOrExternal(input.content);
  const destLower = input.destination.toLowerCase();

  // 1. Secrets are NEVER transmitted externally or to models unredacted
  if (analysis.classification === 'secret') {
    if (input.destinationType === 'external_tool' || input.destinationType === 'mcp' || input.destinationType === 'external_provider') {
      return {
        allowed: false,
        action: 'block',
        classification: 'secret',
        reasons: [
          ...analysis.reasons,
          `Privacy Firewall bloqueou envio de segredos (${sanitized.detectedSecrets.join(', ')}) para destino externo '${input.destination}'.`,
        ],
        sanitizedPreview: sanitized.sanitizedText.slice(0, 400),
        blockedByRule: 'privacy_firewall:no_secret_exfiltration',
      };
    }

    return {
      allowed: true,
      action: 'redact_and_allow',
      classification: 'secret',
      reasons: [
        ...analysis.reasons,
        `${sanitized.redactedCount} credencial(is)/segredo(s) removida(s) automaticamente antes do processamento.`,
      ],
      sanitizedPreview: sanitized.sanitizedText.slice(0, 400),
      blockedByRule: 'privacy_firewall:auto_secret_redaction',
    };
  }

  // 2. Check explicit policy blockedDestinations (respecting enabled, effect, scope & non-empty entries)
  for (const pol of input.policies || []) {
    if (!pol.enabled) continue;
    if (pol.effect !== 'deny') continue;
    if (pol.scope !== 'global' && pol.targetId && pol.targetId !== '*') {
      const targetLower = pol.targetId.toLowerCase();
      if (!destLower.includes(targetLower) && input.destinationType.toLowerCase() !== targetLower) {
        continue;
      }
    }
    const blocked = (pol.rules?.blockedDestinations || [])
      .map((b) => b.trim().toLowerCase())
      .filter((b) => b.length >= 2);
    if (blocked.some((b) => destLower.includes(b))) {
      return {
        allowed: false,
        action: 'block',
        classification: analysis.classification,
        reasons: [
          ...analysis.reasons,
          `Destino '${input.destination}' bloqueado pela política '${pol.name}'.`,
        ],
        blockedByRule: `policy:${pol.name}`,
      };
    }
  }

  // 3. Confidential or Sensitive data to external providers without explicit opt-in
  if (
    (analysis.classification === 'confidential' || analysis.classification === 'sensitive') &&
    (input.destinationType === 'external_provider' || input.destinationType === 'mcp')
  ) {
    if (!input.providerAllowsSensitiveData) {
      return {
        allowed: false,
        action: 'block',
        classification: analysis.classification,
        reasons: [
          ...analysis.reasons,
          `Dados classificados como '${analysis.classification}' não podem ser enviados ao destino '${input.destination}' sem autorização explícita para dados sensíveis.`,
        ],
        blockedByRule: 'privacy_firewall:sensitive_external_block',
      };
    }
    return {
      allowed: false,
      action: 'require_approval',
      classification: analysis.classification,
      reasons: [
        ...analysis.reasons,
        `Envio de dados '${analysis.classification}' para '${input.destination}' requer confirmação prévia.`,
      ],
      blockedByRule: 'privacy_firewall:sensitive_approval_required',
    };
  }

  // 4. Confidential data to external tool (e.g., sending email with CPF/card)
  if (analysis.classification === 'confidential' && input.destinationType === 'external_tool') {
    return {
      allowed: false,
      action: 'require_approval',
      classification: 'confidential',
      reasons: [
        ...analysis.reasons,
        `Ação externa contendo dados confidenciais exige aprovação explícita e revisão do Action Preview.`,
      ],
      blockedByRule: 'privacy_firewall:confidential_tool_approval',
    };
  }

  return {
    allowed: true,
    action: 'allow',
    classification: analysis.classification,
    reasons: analysis.reasons,
  };
}

/**
 * Action Preview Builder (Section 23):
 * Explains changes, resources, recipients, classification, consequences, and reversibility BEFORE execution.
 */
export function buildActionPreview(input: {
  toolId: string;
  operation: string;
  resource: string;
  dataAccessed: string;
  possibleEffects: string;
  dataDestination: string;
  contentPreview?: string;
  recipient?: string;
}): ActionPreviewPayload {
  const analysis = classifyDataSensitivity(
    `${input.resource} ${input.contentPreview || ''} ${input.recipient || ''}`
  );

  const op = input.operation.toLowerCase();
  const tool = input.toolId.toLowerCase();

  let reversibility: ActionPreviewPayload['reversibility'] = 'reversible_internal';
  if (
    op.includes('send') ||
    op.includes('call_remote') ||
    tool === 'mcp' ||
    (tool === 'gmail' && op === 'send_message')
  ) {
    reversibility = 'irreversible_external';
  } else if (
    op.includes('delete') ||
    op.includes('trash') ||
    op.includes('create_event') ||
    op.includes('create_document') ||
    op.includes('create_spreadsheet') ||
    op.includes('create_folder') ||
    op.includes('create_task')
  ) {
    reversibility = 'partially_reversible';
  }

  const affectedResources = [input.resource || '*'];
  if (input.dataDestination) {
    affectedResources.push(input.dataDestination);
  }

  return {
    toolId: input.toolId,
    operation: input.operation,
    resource: input.resource || '*',
    intendedChanges: input.possibleEffects,
    affectedResources: Array.from(new Set(affectedResources)),
    recipients: input.recipient ? [input.recipient] : undefined,
    dataClassification: analysis.classification,
    consequences:
      reversibility === 'irreversible_external'
        ? 'Ação externa irreversível após execução. Não pode ser desfeita pelo Time Machine.'
        : reversibility === 'partially_reversible'
          ? 'Modificação em serviço externo conectado; pode exigir reversão manual na conta externa.'
          : 'Ação interna do EPOCH (leitura ou estado interno reversível).',
    reversibility,
    requiredPermission: `${input.toolId}:${input.operation}`,
  };
}

export interface PermissionSimulationInput {
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
  toolId: string;
  operation: string;
  resource: string;
  dataDestination: string;
  destinationType?: PrivacyFirewallCheckInput['destinationType'];
  riskLevel: RiskLevel;
  recipient?: string;
  domain?: string;
  folder?: string;
  fileSizeBytes?: number;
  sensitivity?: 'low' | 'medium' | 'high';
  samplePayload?: string;
  triggeredByExternalContent?: boolean;
  providerAllowsSensitiveData?: boolean;
  simulatedHourMinute?: string; // optional HH:MM override for time-window testing
}

export interface PermissionSimulationResult {
  finalDecision: 'allowed' | 'requires_approval' | 'denied';
  permissionResult: PermissionEvaluationResult;
  firewallResult: PrivacyFirewallDecision;
  actionPreview: ActionPreviewPayload;
  explanation: string;
  executed: false;
}

/**
 * Permission Simulator (Section 22):
 * Evaluates a scenario against the EXACT Permission Engine + Privacy Firewall without executing anything.
 */
export function simulatePermissionScenario(
  input: PermissionSimulationInput
): PermissionSimulationResult {
  let simNow = new Date();
  if (input.simulatedHourMinute && /^([01]\d|2[0-3]):([0-5]\d)$/.test(input.simulatedHourMinute)) {
    const [h, m] = input.simulatedHourMinute.split(':').map(Number);
    simNow = new Date();
    simNow.setHours(h, m, 0, 0);
  }

  const context: ToolAccessContext = {
    toolId: input.toolId,
    operation: input.operation,
    resource: input.resource || '*',
    purpose: `Simulação de cenário para ${input.toolId}:${input.operation}`,
    dataAccessed: `Recurso ${input.resource || '*'}`,
    possibleEffects: `Operação simulada ${input.operation} em ${input.toolId}`,
    dataDestination: input.dataDestination || 'Sessão privada do EPOCH',
    riskLevel: input.riskLevel,
    recipient: input.recipient,
    domain: input.domain || (input.recipient?.includes('@') ? input.recipient.split('@')[1] : undefined),
    folder: input.folder,
    fileSizeBytes: input.fileSizeBytes,
    sensitivity: input.sensitivity,
    triggeredByExternalContent: input.triggeredByExternalContent,
    now: simNow,
  };

  const permissionResult = evaluateToolPermission({
    emergencyStop: input.emergencyStop,
    permissions: input.permissions,
    policies: input.policies,
    context,
  });

  const firewallResult = evaluatePrivacyFirewall({
    content: input.samplePayload || `${input.resource} ${input.recipient || ''}`,
    origin: 'permission_simulator',
    purpose: context.purpose,
    destination: context.dataDestination,
    destinationType: input.destinationType || (input.toolId === 'mcp' ? 'mcp' : 'external_tool'),
    providerAllowsSensitiveData: input.providerAllowsSensitiveData,
    policies: input.policies,
  });

  const actionPreview = buildActionPreview({
    toolId: input.toolId,
    operation: input.operation,
    resource: context.resource,
    dataAccessed: context.dataAccessed,
    possibleEffects: context.possibleEffects,
    dataDestination: context.dataDestination,
    contentPreview: input.samplePayload,
    recipient: input.recipient,
  });

  let finalDecision: PermissionSimulationResult['finalDecision'] = 'requires_approval';
  if (!firewallResult.allowed && firewallResult.action === 'block') {
    finalDecision = 'denied';
  } else if (!permissionResult.allowed) {
    finalDecision = permissionResult.deniedPermanently || input.emergencyStop || input.triggeredByExternalContent
      ? 'denied'
      : 'requires_approval';
  } else if (firewallResult.action === 'require_approval') {
    finalDecision = 'requires_approval';
  } else {
    finalDecision = 'allowed';
  }

  const explanation = [
    `Motor de Permissões: ${permissionResult.reason}`,
    `Privacy Firewall (${firewallResult.classification}): ${firewallResult.reasons[firewallResult.reasons.length - 1] || 'Verificado.'}`,
    `Reversibilidade: ${actionPreview.consequences}`,
  ].join(' | ');

  return {
    finalDecision,
    permissionResult,
    firewallResult,
    actionPreview,
    explanation,
    executed: false,
  };
}

/**
 * Time Machine Safe Restore Guard (Section 24):
 * Restoring internal state snapshots MUST NEVER reactivate revoked permissions or disable emergency stop.
 */
const FORBIDDEN_RESTORE_KEYS = new Set([
  'permissions',
  'policies',
  'emergencyStop',
  'emergencyStopActive',
  'ownerId',
  'googleSub',
  'allowedEmail',
  'role',
]);

export function validateSnapshotRestore(snapshot: Pick<StateSnapshotRecord, 'targetType' | 'targetId' | 'payloadJson' | 'reversible'>): {
  ok: true;
  sanitizedPayload: Record<string, unknown>;
  strippedSecurityFields: string[];
} | {
  ok: false;
  error: string;
} {
  if (!snapshot.reversible) {
    return {
      ok: false,
      error: 'Este snapshot não é reversível (ações externas não podem ser desfeitas pelo Time Machine).',
    };
  }

  const allowedTargets = new Set(['memory', 'skill', 'settings', 'workflow', 'goal']);
  if (!allowedTargets.has(snapshot.targetType)) {
    return {
      ok: false,
      error: `Tipo de alvo '${snapshot.targetType}' não permitido para restauração pelo Time Machine.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(snapshot.payloadJson);
  } catch {
    return {
      ok: false,
      error: 'O payload JSON do snapshot está corrompido e não pode ser restaurado.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'O payload do snapshot deve ser um objeto JSON válido.',
    };
  }

  const sanitizedPayload: Record<string, unknown> = {};
  const strippedSecurityFields: string[] = [];

  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (FORBIDDEN_RESTORE_KEYS.has(k)) {
      strippedSecurityFields.push(k);
      continue;
    }
    sanitizedPayload[k] = v;
  }

  return {
    ok: true,
    sanitizedPayload,
    strippedSecurityFields,
  };
}
