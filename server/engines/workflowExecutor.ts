import type {
  McpServerRecord,
  PermissionRecord,
  PolicyRecord,
  WorkflowNode,
} from '../../src/types/epoch';
import { validateWorkflowGraph } from './cognitiveEngine';
import { calculateBackoffMs } from './plannerEngine';
import { executeRegisteredTool, resolveToolDefinition, ToolIdempotencyLedger } from './toolEngine';

export interface WorkflowNodeExecutionTrace {
  nodeId: string;
  label: string;
  kind: WorkflowNode['kind'];
  status: 'executed' | 'awaiting_permission' | 'denied' | 'failed' | 'skipped';
  summary: string;
  durationMs: number;
  outputPreview?: string;
  permissionRequest?: Record<string, unknown>;
}

export interface WorkflowExecutionResult {
  workflowName: string;
  status: 'completed' | 'awaiting_permission' | 'failed';
  stepsExecuted: number;
  traces: WorkflowNodeExecutionTrace[];
  pendingPermissionNodeId?: string;
  pendingPermissionRequest?: Record<string, unknown>;
  error?: string;
}

/**
 * Executes a validated Workflow DAG topologically under Zero Trust permissions.
 * - Rejects cycles via validateWorkflowGraph.
 * - Executes `tool_action` nodes via executeRegisteredTool with idempotency + Privacy Firewall + taint guard.
 * - Stops safely and surfaces `permissionRequest` on `awaiting_permission` or `approval` gates.
 */
export async function executeWorkflowDag(params: {
  name: string;
  nodes: WorkflowNode[];
  variables?: Record<string, string>;
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
  mcpServers: McpServerRecord[];
  googleAccessToken?: string;
  runId?: string;
  runModelStep?: (node: WorkflowNode, priorOutputs: Record<string, string>) => Promise<string>;
  maxNodes?: number;
}): Promise<WorkflowExecutionResult> {
  const validation = validateWorkflowGraph(params.nodes);
  if (!validation.valid) {
    return {
      workflowName: params.name,
      status: 'failed',
      stepsExecuted: 0,
      traces: [],
      error: `Grafo de workflow inválido: ${validation.errors.join(' ')}`,
    };
  }

  const maxNodes = Math.min(25, Math.max(1, params.maxNodes ?? 20));
  const byId = new Map(params.nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  for (const n of params.nodes) {
    if (!inDegree.has(n.id)) inDegree.set(n.id, 0);
  }
  for (const n of params.nodes) {
    for (const nextId of n.nextIds || []) {
      if (byId.has(nextId)) {
        inDegree.set(nextId, (inDegree.get(nextId) || 0) + 1);
      }
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const idempotencyLedger = new ToolIdempotencyLedger();
  const activePermissions = params.permissions.map((p) => ({ ...p }));
  const outputs: Record<string, string> = {};
  const traces: WorkflowNodeExecutionTrace[] = [];
  let hasSeenUntrusted = false;
  let stepsExecuted = 0;

  while (queue.length > 0 && stepsExecuted < maxNodes) {
    const nodeId = queue.shift()!;
    const node = byId.get(nodeId);
    if (!node) continue;

    const t0 = Date.now();
    let trace: WorkflowNodeExecutionTrace;

    if (node.kind === 'trigger') {
      trace = {
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: 'executed',
        summary: `Gatilho '${node.label}' ativado.`,
        durationMs: Date.now() - t0,
      };
    } else if (node.kind === 'approval') {
      const explicitApproved = params.variables?.[`approve_${node.id}`] === 'true';
      if (!explicitApproved) {
        trace = {
          nodeId: node.id,
          label: node.label,
          kind: node.kind,
          status: 'awaiting_permission',
          summary: `Pausado em gate de aprovação explícita: '${node.label}'.`,
          durationMs: Date.now() - t0,
        };
        traces.push(trace);
        return {
          workflowName: params.name,
          status: 'awaiting_permission',
          stepsExecuted,
          traces,
          pendingPermissionNodeId: node.id,
        };
      }
      trace = {
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: 'executed',
        summary: `Aprovação '${node.label}' confirmada.`,
        durationMs: Date.now() - t0,
      };
    } else if (node.kind === 'condition') {
      trace = {
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: 'executed',
        summary: `Condição avaliada: ${node.configSummary || node.label}.`,
        durationMs: Date.now() - t0,
      };
    } else if (node.kind === 'notify') {
      trace = {
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: 'executed',
        summary: `Notificação registrada: ${node.configSummary || node.label}.`,
        durationMs: Date.now() - t0,
      };
    } else if (node.kind === 'model_step') {
      if (params.runModelStep) {
        try {
          const text = await params.runModelStep(node, { ...outputs });
          outputs[node.id] = text;
          trace = {
            nodeId: node.id,
            label: node.label,
            kind: node.kind,
            status: 'executed',
            summary: `Etapa de modelo concluída (${text.length} caracteres).`,
            durationMs: Date.now() - t0,
            outputPreview: text.slice(0, 260),
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Falha na etapa de modelo.';
          trace = {
            nodeId: node.id,
            label: node.label,
            kind: node.kind,
            status: 'failed',
            summary: msg,
            durationMs: Date.now() - t0,
          };
          traces.push(trace);
          return { workflowName: params.name, status: 'failed', stepsExecuted, traces, error: msg };
        }
      } else {
        trace = {
          nodeId: node.id,
          label: node.label,
          kind: node.kind,
          status: 'skipped',
          summary: 'Etapa de modelo ignorada (executor LLM não conectado).',
          durationMs: Date.now() - t0,
        };
      }
    } else {
      // tool_action
      const resolvedTool = resolveToolDefinition(node.toolId || '', node.operation);
      const toolName =
        resolvedTool?.name ||
        (node.toolId && node.operation ? `${node.toolId}_${node.operation}` : node.toolId || '');
      const mappedArgs: Record<string, unknown> = { ...(params.variables || {}) };
      if (!toolName) {
        trace = {
          nodeId: node.id,
          label: node.label,
          kind: node.kind,
          status: 'failed',
          summary: `Nó '${node.label}' sem toolId/operation configurado.`,
          durationMs: Date.now() - t0,
        };
        traces.push(trace);
        return { workflowName: params.name, status: 'failed', stepsExecuted, traces, error: trace.summary };
      }

      const outcome = await executeRegisteredTool(toolName, mappedArgs, {
        emergencyStop: params.emergencyStop,
        permissions: activePermissions,
        policies: params.policies,
        mcpServers: params.mcpServers,
        googleAccessToken: params.googleAccessToken,
        triggeredByExternalContent: hasSeenUntrusted,
        idempotencyLedger,
        runId: params.runId,
      });

      if (outcome.consumePermissionId) {
        const consumed = activePermissions.find((p) => p.id === outcome.consumePermissionId);
        if (consumed) consumed.active = false;
      }
      if (outcome.output && outcome.output.includes('<UNTRUSTED_EXTERNAL_DATA')) {
        hasSeenUntrusted = true;
      }
      if (outcome.output) outputs[node.id] = outcome.output;

      trace = {
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: outcome.status,
        summary: outcome.summary,
        durationMs: Date.now() - t0,
        outputPreview: outcome.output?.slice(0, 260),
        permissionRequest: outcome.permissionRequest,
      };
      traces.push(trace);

      if (outcome.status === 'awaiting_permission') {
        return {
          workflowName: params.name,
          status: 'awaiting_permission',
          stepsExecuted,
          traces,
          pendingPermissionNodeId: node.id,
          pendingPermissionRequest: outcome.permissionRequest,
        };
      }
      if (outcome.status === 'denied' || outcome.status === 'failed') {
        // Brief deterministic backoff note for retry readiness
        void calculateBackoffMs(0, 250, 2000);
        return {
          workflowName: params.name,
          status: 'failed',
          stepsExecuted,
          traces,
          error: outcome.summary,
        };
      }
      stepsExecuted += 1;
      for (const nextId of node.nextIds || []) {
        if (!inDegree.has(nextId)) continue;
        const nextDeg = (inDegree.get(nextId) || 1) - 1;
        inDegree.set(nextId, nextDeg);
        if (nextDeg === 0) queue.push(nextId);
      }
      continue;
    }

    traces.push(trace);
    stepsExecuted += 1;
    for (const nextId of node.nextIds || []) {
      if (!inDegree.has(nextId)) continue;
      const nextDeg = (inDegree.get(nextId) || 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) queue.push(nextId);
    }
  }

  return {
    workflowName: params.name,
    status: 'completed',
    stepsExecuted,
    traces,
  };
}
