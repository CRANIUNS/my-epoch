import type {
  AuditLogRecord,
  ExperienceRecord,
  GoalRecord,
  MemoryRecord,
  SkillRecord,
  TaskRecord,
  UsageMetricRecord,
} from '../types/epoch';

export interface BackendObservabilityCounters {
  totalRuns: number;
  totalToolCalls: number;
  totalToolFailures: number;
  duplicateOpsPrevented: number;
  firewallBlocks: number;
  promptInjectionGuards: number;
  totalHeartbeats: number;
  lastHeartbeatAt: string | null;
  avgToolLatencyMs: number;
}

export interface MaturityBaselineMetrics {
  taskCompletionRatePct: number | null;
  taskFailureRatePct: number | null;
  completedTasks: number;
  failedTasks: number;
  totalTasks: number;
  experienceSuccessRatePct: number | null;
  verifiedExperiencesCount: number;
  confirmedMemoriesRatioPct: number | null;
  activeMemoriesCount: number;
  activeSkillsCount: number;
  totalSkillReuses: number;
  activeGoalsCount: number;
  avgGoalProgressPct: number | null;
  totalModelCalls: number;
  totalEstimatedTokens: number;
  policyAndFirewallBlocks: number;
  duplicateOpsPrevented: number;
  promptInjectionGuards: number;
  avgToolLatencyMs: number;
  auditEventsCount: number;
}

/**
 * Computes strictly objective, verifiable maturity baseline metrics (Phase IV Section 17).
 * Never invents arbitrary intelligence scores or fake percentages when sample size is 0.
 */
export function computeMaturityBaseline(input: {
  tasks: TaskRecord[];
  experiences: ExperienceRecord[];
  memories: MemoryRecord[];
  skills: SkillRecord[];
  goals: GoalRecord[];
  usage: UsageMetricRecord[];
  auditLogs: AuditLogRecord[];
  backendCounters?: Partial<BackendObservabilityCounters>;
}): MaturityBaselineMetrics {
  const completedTasks = input.tasks.filter((t) => t.status === 'completed').length;
  const failedTasks = input.tasks.filter((t) => t.status === 'failed').length;
  const terminalTasks = completedTasks + failedTasks;

  const taskCompletionRatePct =
    terminalTasks > 0 ? Math.round((completedTasks / terminalTasks) * 100) : null;
  const taskFailureRatePct =
    terminalTasks > 0 ? Math.round((failedTasks / terminalTasks) * 100) : null;

  const activeExperiences = input.experiences.filter((e) => !e.archived);
  const successExp = activeExperiences.filter((e) => e.outcome === 'success').length;
  const experienceSuccessRatePct =
    activeExperiences.length > 0 ? Math.round((successExp / activeExperiences.length) * 100) : null;

  const activeMemories = input.memories.filter((m) => !m.archived);
  const confirmedMemories = activeMemories.filter((m) => m.confirmed).length;
  const confirmedMemoriesRatioPct =
    activeMemories.length > 0 ? Math.round((confirmedMemories / activeMemories.length) * 100) : null;

  const activeSkills = input.skills.filter((s) => s.enabled);
  const totalSkillReuses = input.skills.reduce((sum, s) => sum + (s.usageCount || 0), 0);

  const activeGoals = input.goals.filter((g) => g.status === 'active');
  const avgGoalProgressPct =
    activeGoals.length > 0
      ? Math.round(activeGoals.reduce((sum, g) => sum + (g.progressPercent || 0), 0) / activeGoals.length)
      : null;

  const totalModelCalls = input.usage.reduce((sum, u) => sum + (u.modelCalls || 0), 0);
  const totalEstimatedTokens = input.usage.reduce((sum, u) => sum + (u.estimatedTokens || 0), 0);

  const deniedAuditCount = input.auditLogs.filter((a) => a.outcome === 'denied').length;
  const policyAndFirewallBlocks = Math.max(
    deniedAuditCount,
    input.backendCounters?.firewallBlocks || 0
  );

  return {
    taskCompletionRatePct,
    taskFailureRatePct,
    completedTasks,
    failedTasks,
    totalTasks: input.tasks.length,
    experienceSuccessRatePct,
    verifiedExperiencesCount: activeExperiences.length,
    confirmedMemoriesRatioPct,
    activeMemoriesCount: activeMemories.length,
    activeSkillsCount: activeSkills.length,
    totalSkillReuses,
    activeGoalsCount: activeGoals.length,
    avgGoalProgressPct,
    totalModelCalls,
    totalEstimatedTokens,
    policyAndFirewallBlocks,
    duplicateOpsPrevented: input.backendCounters?.duplicateOpsPrevented || 0,
    promptInjectionGuards: input.backendCounters?.promptInjectionGuards || 0,
    avgToolLatencyMs: input.backendCounters?.avgToolLatencyMs || 0,
    auditEventsCount: input.auditLogs.length,
  };
}
