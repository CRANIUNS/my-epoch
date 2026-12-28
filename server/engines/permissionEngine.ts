import type {
  PermissionRecord,
  PermissionRequestRecord,
  PolicyConditions,
  PolicyRecord,
  RiskLevel,
} from '../../src/types/epoch';

export interface ToolAccessContext {
  toolId: string;
  operation: string;
  resource: string;
  purpose: string;
  dataAccessed: string;
  possibleEffects: string;
  dataDestination: string;
  riskLevel: RiskLevel;
  recipient?: string;
  domain?: string;
  folder?: string;
  fileSizeBytes?: number;
  sensitivity?: 'low' | 'medium' | 'high';
  recentOpsLastHour?: number;
  triggeredByExternalContent?: boolean;
  timezone?: string;
  now?: Date;
}

export interface PermissionEvaluationInput {
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
  context: ToolAccessContext;
}

export type PermissionEvaluationResult =
  | {
      allowed: true;
      matchedPermissionId: string;
      consumeOnce?: boolean;
      reason: string;
    }
  | {
      allowed: false;
      deniedPermanently: boolean;
      reason: string;
      requestPayload?: Omit<PermissionRequestRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
    };

function matchesPattern(pattern: string, value: string): boolean {
  if (!pattern || pattern === '*') return true;
  if (pattern.endsWith('*')) {
    return value.toLowerCase().startsWith(pattern.slice(0, -1).toLowerCase());
  }
  return pattern.toLowerCase() === value.toLowerCase();
}

function parseMinutes(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

const SENSITIVITY_RANK: Record<'low' | 'medium' | 'high', number> = {
  low: 1,
  medium: 2,
  high: 3,
};

function extractRecipients(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;]/)
    .map((part) => {
      const angled = /<([^>]+)>/.exec(part);
      return (angled ? angled[1] : part).trim().toLowerCase();
    })
    .filter(Boolean);
}

function getCurrentMinutes(now: Date, timezone?: string): number {
  if (timezone) {
    try {
      const formatted = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(now);
      const m = /^(\d{2}):(\d{2})$/.exec(formatted);
      if (m) return Number(m[1]) * 60 + Number(m[2]);
    } catch {
      // Fallback to local clock if invalid timezone string
    }
  }
  return now.getHours() * 60 + now.getMinutes();
}

export function evaluateConditions(
  conditions: PolicyConditions | undefined,
  ctx: ToolAccessContext,
  mode: 'allow_constraint' | 'deny_match' = 'allow_constraint'
): { satisfied: boolean; reason?: string } {
  if (!conditions) return { satisfied: true };
  const now = ctx.now || new Date();
  const isAllow = mode === 'allow_constraint';

  if (conditions.timeWindowStart && conditions.timeWindowEnd) {
    const start = parseMinutes(conditions.timeWindowStart);
    const end = parseMinutes(conditions.timeWindowEnd);
    if (start === null || end === null) {
      if (isAllow) {
        return {
          satisfied: false,
          reason: `Janela de horário malformada (${conditions.timeWindowStart}–${conditions.timeWindowEnd}); bloqueado por segurança.`,
        };
      }
    } else {
      const current = getCurrentMinutes(now, ctx.timezone);
      const inWindow =
        start <= end
          ? current >= start && current <= end
          : current >= start || current <= end;
      if (!inWindow) {
        return {
          satisfied: false,
          reason: `Fora da janela de horário permitida (${conditions.timeWindowStart}–${conditions.timeWindowEnd}).`,
        };
      }
    }
  }

  if (conditions.allowedRecipients && conditions.allowedRecipients.length > 0) {
    const recipients = extractRecipients(ctx.recipient);
    if (recipients.length === 0) {
      if (isAllow) {
        return { satisfied: false, reason: 'Destinatário ausente para validação da lista permitida.' };
      }
      return { satisfied: false, reason: 'Sem destinatário correspondente à regra.' };
    }
    const allMatch = recipients.every((rec) =>
      conditions.allowedRecipients!.some((r) => matchesPattern(r, rec))
    );
    const anyMatch = recipients.some((rec) =>
      conditions.allowedRecipients!.some((r) => matchesPattern(r, rec))
    );
    if (isAllow ? !allMatch : !anyMatch) {
      return { satisfied: false, reason: `Destinatário '${ctx.recipient}' não está na lista permitida.` };
    }
  }

  if (conditions.allowedDomains && conditions.allowedDomains.length > 0) {
    const recipients = extractRecipients(ctx.recipient);
    const domains =
      recipients.length > 0
        ? recipients.map((r) => {
            const parts = r.split('@');
            return parts.length === 2 ? parts[1] : '';
          })
        : ctx.domain
          ? [ctx.domain.trim().toLowerCase()]
          : [];
    if (domains.length === 0 || domains.some((d) => !d)) {
      if (isAllow) {
        return { satisfied: false, reason: 'Domínio ausente ou malformado para validação da política.' };
      }
      return { satisfied: false, reason: 'Sem domínio correspondente à regra.' };
    }
    const allMatch = domains.every((dom) =>
      conditions.allowedDomains!.some((d) => matchesPattern(d, dom))
    );
    const anyMatch = domains.some((dom) =>
      conditions.allowedDomains!.some((d) => matchesPattern(d, dom))
    );
    if (isAllow ? !allMatch : !anyMatch) {
      return { satisfied: false, reason: `Domínio '${domains.join(', ')}' não está permitido pela política.` };
    }
  }

  if (conditions.allowedFolders && conditions.allowedFolders.length > 0) {
    if (!ctx.folder) {
      if (isAllow) {
        return { satisfied: false, reason: 'Pasta não informada para validação de escopo.' };
      }
      return { satisfied: false, reason: 'Sem pasta correspondente à regra.' };
    }
    const match = conditions.allowedFolders.some((f) =>
      matchesPattern(f, ctx.folder!)
    );
    if (!match) {
      return { satisfied: false, reason: `Pasta '${ctx.folder}' fora do escopo autorizado.` };
    }
  }

  if (typeof conditions.maxFileSizeBytes === 'number') {
    if (typeof ctx.fileSizeBytes !== 'number') {
      if (isAllow) {
        return { satisfied: false, reason: 'Tamanho do arquivo ausente para validação do limite.' };
      }
      return { satisfied: false };
    }
    const exceeded = ctx.fileSizeBytes > conditions.maxFileSizeBytes;
    if (isAllow ? exceeded : !exceeded) {
      return {
        satisfied: false,
        reason: `Arquivo excede o limite permitido (${conditions.maxFileSizeBytes} bytes).`,
      };
    }
  }

  if (typeof conditions.maxOperationsPerHour === 'number') {
    if (typeof ctx.recentOpsLastHour !== 'number') {
      if (isAllow) {
        return { satisfied: false, reason: 'Contagem de operações/hora indisponível para validação.' };
      }
      return { satisfied: false };
    }
    const exceeded = ctx.recentOpsLastHour >= conditions.maxOperationsPerHour;
    if (isAllow ? exceeded : !exceeded) {
      return {
        satisfied: false,
        reason: `Limite de frequência atingido (${conditions.maxOperationsPerHour}/hora).`,
      };
    }
  }

  if (conditions.maxSensitivity) {
    if (!ctx.sensitivity) {
      if (isAllow) {
        return { satisfied: false, reason: 'Classificação de sensibilidade ausente para validação.' };
      }
      return { satisfied: false };
    }
    const exceeded = SENSITIVITY_RANK[ctx.sensitivity] > SENSITIVITY_RANK[conditions.maxSensitivity];
    if (isAllow ? exceeded : !exceeded) {
      return {
        satisfied: false,
        reason: `Sensibilidade '${ctx.sensitivity}' acima do máximo autorizado ('${conditions.maxSensitivity}').`,
      };
    }
  }

  if (conditions.blockedDestinations && conditions.blockedDestinations.length > 0) {
    const cleanBlocked = conditions.blockedDestinations
      .map((d) => d.trim().toLowerCase())
      .filter((d) => d.length >= 2);
    const matchesBlocked = cleanBlocked.some((dest) =>
      ctx.dataDestination.toLowerCase().includes(dest)
    );
    if (isAllow ? matchesBlocked : !matchesBlocked) {
      return {
        satisfied: false,
        reason: `Destino de dados '${ctx.dataDestination}' bloqueado por política.`,
      };
    }
  }

  return { satisfied: true };
}

/**
 * Zero Trust Permission Engine:
 * - Zero permissions granted by default.
 * - Emergency Stop immediately denies all operations.
 * - Untrusted external content can NEVER authorize operations.
 * - Explicit deny / deny_permanent always overrides allow.
 * - Policies & conditional grants are verified before every execution.
 */
export function evaluateToolPermission(
  input: PermissionEvaluationInput
): PermissionEvaluationResult {
  const { emergencyStop, permissions, policies, context } = input;
  const now = context.now || new Date();

  if (emergencyStop) {
    return {
      allowed: false,
      deniedPermanently: false,
      reason:
        'Interruptor de emergência ativo: todas as operações autônomas e autorizações temporárias estão suspensas.',
    };
  }

  if (context.triggeredByExternalContent) {
    return {
      allowed: false,
      deniedPermanently: false,
      reason:
        'Bloqueado por proteção contra prompt injection: conteúdo externo não confiável nunca concede autorização operacional. Confirmação explícita necessária.',
      requestPayload: {
        toolId: context.toolId,
        operation: context.operation,
        resource: context.resource,
        purpose: `[Proteção contra Prompt Injection] ${context.purpose}`,
        dataAccessed: context.dataAccessed,
        possibleEffects: context.possibleEffects,
        dataDestination: context.dataDestination,
        riskLevel: context.riskLevel === 'low' ? 'medium' : context.riskLevel,
        requestedDuration: 'once',
        status: 'pending',
      },
    };
  }

  // 1. Evaluate explicit global, tool, or provider deny policies first
  const applicablePolicies = policies.filter(
    (p) =>
      p.enabled &&
      (p.scope === 'global' ||
        (p.scope === 'tool' &&
          (p.targetId === '*' ||
            p.targetId === context.toolId ||
            p.targetId === `${context.toolId}:${context.operation}`)) ||
        (p.scope === 'provider' &&
          (p.targetId === '*' ||
            context.dataDestination.toLowerCase().includes(p.targetId.toLowerCase()))))
  );

  for (const policy of applicablePolicies) {
    if (policy.effect === 'deny') {
      const condCheck = evaluateConditions(policy.rules, context, 'deny_match');
      if (condCheck.satisfied) {
        return {
          allowed: false,
          deniedPermanently: true,
          reason: `Bloqueado pela política '${policy.name}': ${policy.naturalLanguage}`,
        };
      }
    }
  }

  // 2. Match granular permissions for this exact toolId + operation
  const matchingPermissions = permissions.filter(
    (p) =>
      p.active &&
      p.toolId === context.toolId &&
      p.operation === context.operation &&
      matchesPattern(p.resourcePattern, context.resource)
  );

  // Explicit permanent or active deny takes precedence
  const explicitDeny = matchingPermissions.find(
    (p) => p.decision === 'deny_permanent' || p.decision === 'deny'
  );
  if (explicitDeny) {
    return {
      allowed: false,
      deniedPermanently: explicitDeny.decision === 'deny_permanent',
      reason:
        explicitDeny.decision === 'deny_permanent'
          ? `Operação ${context.toolId}:${context.operation} negada permanentemente pelo proprietário.`
          : `Operação ${context.toolId}:${context.operation} negada pela configuração atual.`,
    };
  }

  // 3. Check if a policy mandates explicit approval even if a grant exists (respecting policy.rules if set)
  const requireApprovalPolicy = applicablePolicies.find((p) => {
    if (p.effect !== 'require_approval') return false;
    if (!p.rules || Object.keys(p.rules).length === 0) return true;
    return evaluateConditions(p.rules, context, 'deny_match').satisfied;
  });

  // 4. Find valid active allow grant
  for (const perm of matchingPermissions) {
    if (perm.decision === 'allow_timed') {
      if (!perm.expiresAt) {
        continue; // allow_timed without expiresAt is invalid and never permanent
      }
      const exp = new Date(perm.expiresAt);
      if (Number.isNaN(exp.getTime()) || now.getTime() > exp.getTime()) {
        continue; // Expired grant is ignored
      }
    }

    if (requireApprovalPolicy && perm.decision !== 'allow_once') {
      continue;
    }

    if (
      perm.decision === 'allow_permanent' ||
      perm.decision === 'allow_session' ||
      perm.decision === 'allow_timed' ||
      perm.decision === 'allow_once' ||
      perm.decision === 'allow_conditional'
    ) {
      const condCheck = evaluateConditions(perm.conditions, context, 'allow_constraint');
      if (!condCheck.satisfied) {
        continue;
      }

      // Also ensure all enabled global/tool/provider allow policies' constraints are met
      let policyBlockedReason: string | null = null;
      for (const policy of applicablePolicies) {
        if (policy.effect === 'allow' && policy.rules) {
          const check = evaluateConditions(policy.rules, context, 'allow_constraint');
          if (!check.satisfied) {
            policyBlockedReason = check.reason || `Política '${policy.name}' não satisfeita.`;
            break;
          }
        }
      }
      if (policyBlockedReason) {
        continue;
      }

      return {
        allowed: true,
        matchedPermissionId: perm.id,
        consumeOnce: perm.decision === 'allow_once',
        reason: `Autorizado por permissão granular (${perm.decision}).`,
      };
    }
  }

  // 5. Default Zero Trust Deny + emit structured 9-field Permission Request
  return {
    allowed: false,
    deniedPermanently: false,
    reason: `Zero Trust: autorização necessária para ${context.toolId}:${context.operation}.`,
    requestPayload: {
      toolId: context.toolId,
      operation: context.operation,
      resource: context.resource,
      purpose: context.purpose,
      dataAccessed: context.dataAccessed,
      possibleEffects: context.possibleEffects,
      dataDestination: context.dataDestination,
      riskLevel: context.riskLevel,
      requestedDuration: context.riskLevel === 'low' ? 'session' : 'once',
      status: 'pending',
    },
  };
}

/**
 * Ensures creating or updating a skill NEVER grants operational permissions automatically.
 */
export function validateSkillPrivilegeBoundary(
  skillKind: 'instruction' | 'workflow' | 'executable',
  existingPermissions: PermissionRecord[],
  requestedToolIds: string[]
): {
  requiresApproval: boolean;
  missingPermissions: string[];
  reason: string;
} {
  const activeSet = new Set(
    existingPermissions
      .filter((p) => p.active && p.decision.startsWith('allow_'))
      .map((p) => `${p.toolId}:${p.operation}`)
  );

  const missingPermissions = requestedToolIds.filter((permKey) => !activeSet.has(permKey));

  if (skillKind === 'executable') {
    return {
      requiresApproval: true,
      missingPermissions,
      reason:
        'Skills com código executável exigem validação de segurança e aprovação explícita do proprietário.',
    };
  }

  return {
    requiresApproval: false,
    missingPermissions,
    reason:
      missingPermissions.length > 0
        ? 'Skill registrada sem herdar permissões automaticamente; ferramentas ausentes exigirão aprovação em tempo de execução.'
        : 'Skill instrucional válida dentro dos privilégios já existentes.',
  };
}
