import crypto from 'node:crypto';
import type {
  McpServerRecord,
  PermissionRecord,
  PolicyRecord,
  RiskLevel,
} from '../../src/types/epoch';
import {
  incrementPromptInjectionGuardCount,
  recordObservabilityEvent,
  redactSecrets,
  wrapUntrustedExternalData,
} from '../security';
import { evaluateToolPermission } from './permissionEngine';
import { classifyDataSensitivity, evaluatePrivacyFirewall } from './privacyFirewall';
import { executeMcpTool } from './mcpManager';
import {
  googleApiRequest,
  resolveGoogleAccessToken,
  type GoogleServiceId,
} from './googleIntegrationLayer';

export interface EpochToolDefinition {
  id: string;
  name: string;
  operation: string;
  category: 'google_workspace' | 'memory' | 'skills' | 'planner' | 'mcp' | 'web';
  description: string;
  riskLevel: RiskLevel;
  timeoutMs: number;
  maxRetries: number;
  dataAccessed: string;
  possibleEffects: string;
  dataDestination: string;
  requiredOAuthScope?: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const EPOCH_TOOL_CATALOG: EpochToolDefinition[] = [
  // ---- Gmail (Granular Operations) ----
  {
    id: 'gmail',
    name: 'gmail_list_messages',
    operation: 'read_messages',
    category: 'google_workspace',
    description: 'Lista e lê metadados ou trechos de mensagens recentes do Gmail.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Assuntos, remetentes e trechos de mensagens do Gmail',
    possibleEffects: 'Somente leitura; nenhuma mensagem será alterada ou enviada',
    dataDestination: 'Processamento na sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/gmail.readonly',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Filtro de pesquisa do Gmail (ex: is:unread).' },
        maxResults: { type: 'integer', description: 'Máximo de mensagens (1 a 15).' },
      },
    },
  },
  {
    id: 'gmail',
    name: 'gmail_read_message',
    operation: 'read_message',
    category: 'google_workspace',
    description: 'Lê o conteúdo completo (cabeçalhos e corpo de texto) de uma mensagem específica do Gmail.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Corpo completo e cabeçalhos de uma mensagem específica do Gmail',
    possibleEffects: 'Somente leitura; nenhuma mensagem será alterada ou enviada',
    dataDestination: 'Processamento na sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/gmail.readonly',
    parameters: {
      type: 'object',
      properties: {
        messageId: { type: 'string', description: 'ID da mensagem retornada por gmail_list_messages.' },
      },
      required: ['messageId'],
    },
  },
  {
    id: 'gmail',
    name: 'gmail_create_draft',
    operation: 'create_draft',
    category: 'google_workspace',
    description: 'Cria um rascunho no Gmail sem enviá-lo.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Caixa de rascunhos do Gmail',
    possibleEffects: 'Cria um novo rascunho editável no Gmail (não envia e-mail)',
    dataDestination: 'Conta Gmail do proprietário',
    requiredOAuthScope: 'https://www.googleapis.com/auth/gmail.compose',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'E-mail do destinatário.' },
        subject: { type: 'string', description: 'Assunto do rascunho.' },
        body: { type: 'string', description: 'Corpo em texto simples.' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    id: 'gmail',
    name: 'gmail_send_message',
    operation: 'send_message',
    category: 'google_workspace',
    description: 'Envia um e-mail real através da conta Gmail do proprietário.',
    riskLevel: 'high',
    timeoutMs: 15000,
    maxRetries: 0,
    dataAccessed: 'Capacidade de envio do Gmail',
    possibleEffects: 'Envia uma mensagem real irreversível para o destinatário externo',
    dataDestination: 'Destinatário de e-mail externo',
    requiredOAuthScope: 'https://www.googleapis.com/auth/gmail.send',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'E-mail do destinatário.' },
        subject: { type: 'string', description: 'Assunto.' },
        body: { type: 'string', description: 'Corpo da mensagem.' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    id: 'gmail',
    name: 'gmail_trash_message',
    operation: 'delete_message',
    category: 'google_workspace',
    description: 'Move uma mensagem do Gmail para a lixeira.',
    riskLevel: 'critical',
    timeoutMs: 12000,
    maxRetries: 0,
    dataAccessed: 'Mensagem específica do Gmail',
    possibleEffects: 'Remove a mensagem da caixa de entrada e a move para a lixeira',
    dataDestination: 'Conta Gmail do proprietário',
    requiredOAuthScope: 'https://www.googleapis.com/auth/gmail.modify',
    parameters: {
      type: 'object',
      properties: {
        messageId: { type: 'string', description: 'ID da mensagem Gmail.' },
      },
      required: ['messageId'],
    },
  },
  // ---- Google Drive ----
  {
    id: 'drive',
    name: 'drive_search_files',
    operation: 'search_files',
    category: 'google_workspace',
    description: 'Pesquisa arquivos e pastas no Google Drive.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Nomes, tipos MIME e metadados de arquivos no Google Drive',
    possibleEffects: 'Somente leitura',
    dataDestination: 'Sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/drive.readonly',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Termo de busca pelo nome do arquivo.' },
        pageSize: { type: 'integer', description: 'Número máximo de resultados (1 a 20).' },
      },
    },
  },
  {
    id: 'drive',
    name: 'drive_create_folder',
    operation: 'create_folder',
    category: 'google_workspace',
    description: 'Cria uma nova pasta no Google Drive.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Estrutura de diretórios do Google Drive',
    possibleEffects: 'Cria uma pasta nova no Google Drive',
    dataDestination: 'Google Drive do proprietário',
    requiredOAuthScope: 'https://www.googleapis.com/auth/drive.file',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome da nova pasta.' },
        parentFolderId: { type: 'string', description: 'ID opcional da pasta pai.' },
      },
      required: ['name'],
    },
  },
  {
    id: 'drive',
    name: 'drive_upload_file',
    operation: 'upload_file',
    category: 'google_workspace',
    description: 'Envia um arquivo de texto, Markdown, JSON ou CSV para o Google Drive.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 0,
    dataAccessed: 'Conteúdo do arquivo enviado ao Google Drive',
    possibleEffects: 'Cria um novo arquivo no Google Drive do proprietário',
    dataDestination: 'Google Drive do proprietário',
    requiredOAuthScope: 'https://www.googleapis.com/auth/drive.file',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome do arquivo (ex: relatorio.md).' },
        content: { type: 'string', description: 'Conteúdo textual do arquivo.' },
        mimeType: { type: 'string', description: 'Tipo MIME (padrão text/plain).' },
        parentFolderId: { type: 'string', description: 'ID opcional da pasta de destino.' },
      },
      required: ['name', 'content'],
    },
  },
  {
    id: 'drive',
    name: 'drive_download_file',
    operation: 'download_file',
    category: 'google_workspace',
    description: 'Baixa ou exporta em texto o conteúdo de um arquivo no Google Drive (até 100 KB).',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 1,
    dataAccessed: 'Conteúdo de um arquivo específico no Google Drive',
    possibleEffects: 'Somente leitura',
    dataDestination: 'Sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/drive.readonly',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID do arquivo no Google Drive.' },
      },
      required: ['fileId'],
    },
  },
  {
    id: 'drive',
    name: 'drive_move_file',
    operation: 'move_file',
    category: 'google_workspace',
    description: 'Move um arquivo acessível para outra pasta no Google Drive.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 0,
    dataAccessed: 'Metadados e localização de pasta do arquivo no Google Drive',
    possibleEffects: 'Altera a pasta pai do arquivo no Google Drive',
    dataDestination: 'Google Drive do proprietário',
    requiredOAuthScope: 'https://www.googleapis.com/auth/drive.file',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID do arquivo a mover.' },
        destinationFolderId: { type: 'string', description: 'ID da pasta de destino.' },
      },
      required: ['fileId', 'destinationFolderId'],
    },
  },
  // ---- Google Docs ----
  {
    id: 'docs',
    name: 'docs_create_document',
    operation: 'create_document',
    category: 'google_workspace',
    description: 'Cria um documento no Google Docs com título e conteúdo inicial.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 1,
    dataAccessed: 'Google Docs do proprietário',
    possibleEffects: 'Cria um novo Google Doc na conta do proprietário',
    dataDestination: 'Google Docs',
    requiredOAuthScope: 'https://www.googleapis.com/auth/documents',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título do documento.' },
        content: { type: 'string', description: 'Texto inicial a inserir.' },
      },
      required: ['title'],
    },
  },
  {
    id: 'docs',
    name: 'docs_read_document',
    operation: 'read_document',
    category: 'google_workspace',
    description: 'Lê o título e o texto estruturado de um documento existente no Google Docs.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Texto completo do documento Google Docs informado',
    possibleEffects: 'Somente leitura',
    dataDestination: 'Sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/documents',
    parameters: {
      type: 'object',
      properties: {
        documentId: { type: 'string', description: 'ID do documento no Google Docs.' },
      },
      required: ['documentId'],
    },
  },
  {
    id: 'docs',
    name: 'docs_edit_document',
    operation: 'edit_document',
    category: 'google_workspace',
    description: 'Edita um documento Google Docs existente anexando texto ao final ou substituindo trechos.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 0,
    dataAccessed: 'Documento Google Docs informado',
    possibleEffects: 'Modifica o conteúdo do documento no Google Docs',
    dataDestination: 'Google Docs',
    requiredOAuthScope: 'https://www.googleapis.com/auth/documents',
    parameters: {
      type: 'object',
      properties: {
        documentId: { type: 'string', description: 'ID do documento Google Docs.' },
        appendText: { type: 'string', description: 'Texto opcional para anexar ao final do documento.' },
        findText: { type: 'string', description: 'Trecho opcional a localizar para substituição.' },
        replaceWith: { type: 'string', description: 'Novo texto substituto quando findText for informado.' },
      },
      required: ['documentId'],
    },
  },
  // ---- Google Sheets ----
  {
    id: 'sheets',
    name: 'sheets_create_spreadsheet',
    operation: 'create_spreadsheet',
    category: 'google_workspace',
    description: 'Cria uma nova planilha no Google Sheets com cabeçalhos e linhas iniciais.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 1,
    dataAccessed: 'Google Sheets do proprietário',
    possibleEffects: 'Cria uma nova planilha na conta do proprietário',
    dataDestination: 'Google Sheets',
    requiredOAuthScope: 'https://www.googleapis.com/auth/spreadsheets',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título da planilha.' },
        rows: {
          type: 'array',
          description: 'Matriz de linhas (cada linha é um array de strings).',
          items: { type: 'array', items: { type: 'string' } },
        },
      },
      required: ['title'],
    },
  },
  {
    id: 'sheets',
    name: 'sheets_read_range',
    operation: 'read_range',
    category: 'google_workspace',
    description: 'Lê valores de um intervalo A1 em uma planilha do Google Sheets.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Células do intervalo informado no Google Sheets',
    possibleEffects: 'Somente leitura',
    dataDestination: 'Sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/spreadsheets',
    parameters: {
      type: 'object',
      properties: {
        spreadsheetId: { type: 'string', description: 'ID da planilha.' },
        range: { type: 'string', description: 'Intervalo A1 (ex: Sheet1!A1:D20 ou A1:D20).' },
      },
      required: ['spreadsheetId', 'range'],
    },
  },
  {
    id: 'sheets',
    name: 'sheets_update_range',
    operation: 'update_range',
    category: 'google_workspace',
    description: 'Atualiza células em um intervalo A1 do Google Sheets com proteção RAW anti-injeção de fórmulas.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 0,
    dataAccessed: 'Intervalo A1 da planilha Google Sheets',
    possibleEffects: 'Sobrescreve os valores no intervalo especificado',
    dataDestination: 'Google Sheets',
    requiredOAuthScope: 'https://www.googleapis.com/auth/spreadsheets',
    parameters: {
      type: 'object',
      properties: {
        spreadsheetId: { type: 'string', description: 'ID da planilha.' },
        range: { type: 'string', description: 'Intervalo A1 de destino (ex: A1:C3).' },
        rows: {
          type: 'array',
          description: 'Matriz de linhas com valores em texto.',
          items: { type: 'array', items: { type: 'string' } },
        },
      },
      required: ['spreadsheetId', 'range', 'rows'],
    },
  },
  {
    id: 'sheets',
    name: 'sheets_append_rows',
    operation: 'append_rows',
    category: 'google_workspace',
    description: 'Anexa novas linhas ao final de uma tabela no Google Sheets com proteção RAW.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 0,
    dataAccessed: 'Tabela da planilha Google Sheets',
    possibleEffects: 'Adiciona novas linhas ao final do intervalo informado',
    dataDestination: 'Google Sheets',
    requiredOAuthScope: 'https://www.googleapis.com/auth/spreadsheets',
    parameters: {
      type: 'object',
      properties: {
        spreadsheetId: { type: 'string', description: 'ID da planilha.' },
        range: { type: 'string', description: 'Intervalo base (ex: A1).' },
        rows: {
          type: 'array',
          description: 'Matriz de linhas a anexar.',
          items: { type: 'array', items: { type: 'string' } },
        },
      },
      required: ['spreadsheetId', 'range', 'rows'],
    },
  },
  // ---- Google Slides ----
  {
    id: 'slides',
    name: 'slides_create_presentation',
    operation: 'create_presentation',
    category: 'google_workspace',
    description: 'Cria uma nova apresentação no Google Slides.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 1,
    dataAccessed: 'Google Slides do proprietário',
    possibleEffects: 'Cria uma apresentação no Google Slides',
    dataDestination: 'Google Slides',
    requiredOAuthScope: 'https://www.googleapis.com/auth/presentations',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título da apresentação.' },
      },
      required: ['title'],
    },
  },
  {
    id: 'slides',
    name: 'slides_edit_presentation',
    operation: 'edit_presentation',
    category: 'google_workspace',
    description: 'Adiciona um novo slide com título/texto ou substitui texto em uma apresentação Google Slides.',
    riskLevel: 'medium',
    timeoutMs: 15000,
    maxRetries: 0,
    dataAccessed: 'Apresentação Google Slides informada',
    possibleEffects: 'Adiciona slide ou altera textos na apresentação',
    dataDestination: 'Google Slides',
    requiredOAuthScope: 'https://www.googleapis.com/auth/presentations',
    parameters: {
      type: 'object',
      properties: {
        presentationId: { type: 'string', description: 'ID da apresentação no Google Slides.' },
        newSlideTitle: { type: 'string', description: 'Título opcional para criar um novo slide.' },
        newSlideBody: { type: 'string', description: 'Texto opcional para inserir no novo slide.' },
        findText: { type: 'string', description: 'Texto opcional a localizar em toda a apresentação.' },
        replaceWith: { type: 'string', description: 'Texto substituto quando findText for informado.' },
      },
      required: ['presentationId'],
    },
  },
  // ---- Google Calendar ----
  {
    id: 'calendar',
    name: 'calendar_list_events',
    operation: 'list_events',
    category: 'google_workspace',
    description: 'Lista compromissos futuros do Google Calendar e detecta conflitos de horário.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Eventos e horários do calendário principal',
    possibleEffects: 'Somente leitura',
    dataDestination: 'Sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/calendar.readonly',
    parameters: {
      type: 'object',
      properties: {
        daysAhead: { type: 'integer', description: 'Quantidade de dias futuros (1 a 30).' },
      },
    },
  },
  {
    id: 'calendar',
    name: 'calendar_create_event',
    operation: 'create_event',
    category: 'google_workspace',
    description: 'Cria um evento no Google Calendar principal.',
    riskLevel: 'high',
    timeoutMs: 12000,
    maxRetries: 0,
    dataAccessed: 'Calendário principal do proprietário',
    possibleEffects: 'Adiciona um novo compromisso na agenda',
    dataDestination: 'Google Calendar',
    requiredOAuthScope: 'https://www.googleapis.com/auth/calendar.events',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Título do compromisso.' },
        startIso: { type: 'string', description: 'Início em ISO 8601.' },
        endIso: { type: 'string', description: 'Fim em ISO 8601.' },
        description: { type: 'string', description: 'Descrição opcional.' },
      },
      required: ['summary', 'startIso', 'endIso'],
    },
  },
  {
    id: 'calendar',
    name: 'calendar_update_event',
    operation: 'update_event',
    category: 'google_workspace',
    description: 'Atualiza título, descrição ou horários de um evento existente no Google Calendar principal.',
    riskLevel: 'high',
    timeoutMs: 12000,
    maxRetries: 0,
    dataAccessed: 'Evento específico do calendário principal',
    possibleEffects: 'Altera dados ou horário de um compromisso agendado',
    dataDestination: 'Google Calendar',
    requiredOAuthScope: 'https://www.googleapis.com/auth/calendar.events',
    parameters: {
      type: 'object',
      properties: {
        eventId: { type: 'string', description: 'ID do evento no Google Calendar.' },
        summary: { type: 'string', description: 'Novo título opcional.' },
        description: { type: 'string', description: 'Nova descrição opcional.' },
        startIso: { type: 'string', description: 'Novo início opcional em ISO 8601.' },
        endIso: { type: 'string', description: 'Novo fim opcional em ISO 8601.' },
      },
      required: ['eventId'],
    },
  },
  // ---- Google Tasks ----
  {
    id: 'gtasks',
    name: 'gtasks_list_tasks',
    operation: 'list_tasks',
    category: 'google_workspace',
    description: 'Lista pendências na lista padrão do Google Tasks.',
    riskLevel: 'low',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Lista de tarefas do Google Tasks',
    possibleEffects: 'Somente leitura',
    dataDestination: 'Sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/tasks',
    parameters: {
      type: 'object',
      properties: {
        showCompleted: { type: 'boolean', description: 'Incluir tarefas concluídas.' },
      },
    },
  },
  {
    id: 'gtasks',
    name: 'gtasks_create_task',
    operation: 'create_task',
    category: 'google_workspace',
    description: 'Cria uma tarefa no Google Tasks.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 0,
    dataAccessed: 'Google Tasks do proprietário',
    possibleEffects: 'Insere uma nova tarefa na lista padrão',
    dataDestination: 'Google Tasks',
    requiredOAuthScope: 'https://www.googleapis.com/auth/tasks',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título da tarefa.' },
        notes: { type: 'string', description: 'Notas adicionais.' },
        dueIso: { type: 'string', description: 'Prazo opcional em ISO 8601.' },
      },
      required: ['title'],
    },
  },
  {
    id: 'gtasks',
    name: 'gtasks_complete_task',
    operation: 'complete_task',
    category: 'google_workspace',
    description: 'Marca uma tarefa existente no Google Tasks como concluída.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 0,
    dataAccessed: 'Tarefa específica no Google Tasks',
    possibleEffects: 'Altera o status da tarefa para concluída',
    dataDestination: 'Google Tasks',
    requiredOAuthScope: 'https://www.googleapis.com/auth/tasks',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'ID da tarefa retornada por gtasks_list_tasks.' },
      },
      required: ['taskId'],
    },
  },
  // ---- Google Contacts ----
  {
    id: 'contacts',
    name: 'contacts_search',
    operation: 'search_contacts',
    category: 'google_workspace',
    description: 'Pesquisa contatos pelo nome ou e-mail via Google People API.',
    riskLevel: 'medium',
    timeoutMs: 12000,
    maxRetries: 1,
    dataAccessed: 'Nomes e e-mails dos contatos salvos',
    possibleEffects: 'Somente leitura',
    dataDestination: 'Sessão privada do EPOCH',
    requiredOAuthScope: 'https://www.googleapis.com/auth/contacts.readonly',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Nome ou e-mail para pesquisar.' },
      },
      required: ['query'],
    },
  },
  // ---- Internal Agent Capabilities (Still gated by Zero Trust!) ----
  {
    id: 'memory',
    name: 'memory_propose',
    operation: 'write_memory',
    category: 'memory',
    description: 'Propõe salvar uma nova memória estruturada no sistema persistente do EPOCH.',
    riskLevel: 'low',
    timeoutMs: 5000,
    maxRetries: 0,
    dataAccessed: 'Base de memórias persistentes do proprietário',
    possibleEffects: 'Adiciona uma entrada de memória classificada (inferida até confirmação)',
    dataDestination: 'Cloud Firestore privado do proprietário',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'episodic | semantic | procedural | operational | reflective' },
        title: { type: 'string', description: 'Título conciso da memória.' },
        content: { type: 'string', description: 'Conteúdo factual ou aprendizado.' },
        sensitivity: { type: 'string', description: 'low | medium | high' },
      },
      required: ['category', 'title', 'content'],
    },
  },
  {
    id: 'skills',
    name: 'skill_propose',
    operation: 'create_skill',
    category: 'skills',
    description: 'Propõe criar ou evoluir uma skill instrucional no formato SKILL.md (nunca concede permissões).',
    riskLevel: 'medium',
    timeoutMs: 5000,
    maxRetries: 0,
    dataAccessed: 'Biblioteca de skills do EPOCH',
    possibleEffects: 'Registra uma nova versão de skill reutilizável sem ampliar privilégios',
    dataDestination: 'Cloud Firestore privado do proprietário',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome da skill.' },
        description: { type: 'string', description: 'Quando usar a skill.' },
        markdown: { type: 'string', description: 'Conteúdo completo em formato SKILL.md.' },
      },
      required: ['name', 'description', 'markdown'],
    },
  },
  {
    id: 'mcp',
    name: 'mcp_call_tool',
    operation: 'call_remote_tool',
    category: 'mcp',
    description: 'Executa uma ferramenta descoberta em um servidor MCP remoto cadastrado.',
    riskLevel: 'high',
    timeoutMs: 15000,
    maxRetries: 0,
    dataAccessed: 'Parâmetros enviados ao servidor MCP remoto',
    possibleEffects: 'Invoca ação externa no servidor MCP especificado',
    dataDestination: 'Servidor MCP remoto cadastrado',
    parameters: {
      type: 'object',
      properties: {
        serverName: { type: 'string', description: 'Nome do servidor MCP cadastrado.' },
        toolName: { type: 'string', description: 'Nome exato da ferramenta MCP.' },
        argumentsJson: { type: 'string', description: 'Objeto JSON serializado com argumentos.' },
      },
      required: ['serverName', 'toolName'],
    },
  },
];

const TOOL_NAME_ALIASES: Record<string, string> = {
  'gmail.search': 'gmail_list_messages',
  'gmail.read': 'gmail_read_message',
  'gmail.draft': 'gmail_create_draft',
  'gmail.send': 'gmail_send_message',
  'gmail.trash': 'gmail_trash_message',
  'drive.search': 'drive_search_files',
  'drive.create_folder': 'drive_create_folder',
  'drive.upload': 'drive_upload_file',
  'drive.download': 'drive_download_file',
  'drive.move': 'drive_move_file',
  'docs.create': 'docs_create_document',
  'docs.read': 'docs_read_document',
  'docs.edit': 'docs_edit_document',
  'sheets.create': 'sheets_create_spreadsheet',
  'sheets.read': 'sheets_read_range',
  'sheets.update': 'sheets_update_range',
  'sheets.append': 'sheets_append_rows',
  'slides.create': 'slides_create_presentation',
  'slides.edit': 'slides_edit_presentation',
  'calendar.list': 'calendar_list_events',
  'calendar.create': 'calendar_create_event',
  'calendar.update': 'calendar_update_event',
  'tasks.list': 'gtasks_list_tasks',
  'tasks.create': 'gtasks_create_task',
  'tasks.complete': 'gtasks_complete_task',
  'gtasks.list': 'gtasks_list_tasks',
  'gtasks.create': 'gtasks_create_task',
  'gtasks.complete': 'gtasks_complete_task',
  'contacts.search': 'contacts_search',
};

export function findToolByName(name: string): EpochToolDefinition | undefined {
  const canonical = TOOL_NAME_ALIASES[name.trim()] || name.trim();
  return EPOCH_TOOL_CATALOG.find((t) => t.name === canonical);
}

/**
 * Resolves a registered tool either by exact tool name (e.g. 'gmail_list_messages'),
 * dot alias (e.g. 'gmail.search'), or by its (toolId, operation) pair (e.g. 'gmail', 'read_messages').
 */
export function resolveToolDefinition(
  toolIdOrName: string,
  operation?: string
): EpochToolDefinition | undefined {
  const idClean = toolIdOrName.trim();
  const opClean = operation?.trim();
  if (!idClean) return undefined;

  const direct = findToolByName(idClean);
  if (direct) return direct;

  if (opClean) {
    const dotted = findToolByName(`${idClean}.${opClean}`);
    if (dotted) return dotted;

    const byPair = EPOCH_TOOL_CATALOG.find(
      (t) => t.id === idClean && t.operation === opClean
    );
    if (byPair) return byPair;

    const byJoined = findToolByName(`${idClean}_${opClean}`);
    if (byJoined) return byJoined;
  }

  return undefined;
}

const SERVICE_DISPLAY_NAMES: Record<string, string> = {
  gmail: 'Gmail',
  drive: 'Google Drive',
  docs: 'Google Docs',
  sheets: 'Google Sheets',
  slides: 'Google Slides',
  calendar: 'Google Calendar',
  gtasks: 'Google Tasks',
  contacts: 'Google Contacts',
};

async function fetchGoogleApi(
  url: string,
  accessToken: string,
  init: RequestInit = {},
  timeoutMs = 12000,
  maxRetries = 0,
  meta?: { serviceId?: GoogleServiceId; requiredScope?: string; expectText?: boolean }
): Promise<{ ok: true; data: Record<string, unknown>; text?: string } | { ok: false; error: string }> {
  const serviceId: GoogleServiceId = meta?.serviceId || 'drive';
  const res = await googleApiRequest<Record<string, unknown>>({
    serviceId,
    serviceName: SERVICE_DISPLAY_NAMES[serviceId] || serviceId,
    url,
    accessToken,
    method: (init.method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | undefined) || 'GET',
    headers: init.headers as Record<string, string> | undefined,
    body: typeof init.body === 'string' ? init.body : undefined,
    timeoutMs,
    maxRetries,
    requiredScope: meta?.requiredScope,
    expectText: meta?.expectText,
  });
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true, data: res.data, text: res.text };
}

function decodeBase64UrlToUtf8(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64').toString('utf8');
}

function extractGmailBodyText(payload: Record<string, unknown> | undefined): string {
  if (!payload) return '';
  const body = payload.body as { data?: string } | undefined;
  const mimeType = String(payload.mimeType || '');
  if (mimeType === 'text/plain' && body?.data) {
    return decodeBase64UrlToUtf8(body.data);
  }
  const parts = Array.isArray(payload.parts) ? (payload.parts as Array<Record<string, unknown>>) : [];
  for (const part of parts) {
    if (String(part.mimeType || '') === 'text/plain') {
      const pBody = part.body as { data?: string } | undefined;
      if (pBody?.data) return decodeBase64UrlToUtf8(pBody.data);
    }
  }
  for (const part of parts) {
    const nested = extractGmailBodyText(part);
    if (nested) return nested;
  }
  if (body?.data) {
    return decodeBase64UrlToUtf8(body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function extractGoogleDocPlainText(doc: Record<string, unknown>): string {
  const body = doc.body as { content?: Array<Record<string, unknown>> } | undefined;
  const elements = Array.isArray(body?.content) ? body.content : [];
  const chunks: string[] = [];
  for (const el of elements) {
    const paragraph = el.paragraph as { elements?: Array<{ textRun?: { content?: string } }> } | undefined;
    if (paragraph?.elements) {
      for (const pEl of paragraph.elements) {
        if (typeof pEl.textRun?.content === 'string') {
          chunks.push(pEl.textRun.content);
        }
      }
    }
  }
  return chunks.join('').trim();
}

function encodeRfc2047Subject(subject: string): string {
  const clean = subject.replace(/[\r\n]/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const b64 = Buffer.from(clean, 'utf8').toString('base64');
  return `=?UTF-8?B?${b64}?=`;
}

function normalizeEmailAddressList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;]/)
    .map((p) => {
      const m = /<([^>]+)>/.exec(p);
      return (m ? m[1] : p).replace(/[\r\n]/g, '').trim();
    })
    .filter(Boolean);
}

function detectCalendarConflicts(
  events: Array<Record<string, unknown>>
): Array<{ eventA: string; eventB: string; overlapStart: string; overlapEnd: string }> {
  const timed = events
    .map((e) => {
      const startStr = (e.start as { dateTime?: string } | undefined)?.dateTime;
      const endStr = (e.end as { dateTime?: string } | undefined)?.dateTime;
      if (!startStr || !endStr) return null;
      const start = Date.parse(startStr);
      const end = Date.parse(endStr);
      if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;
      return { title: String(e.summary || 'Evento sem título'), start, end };
    })
    .filter((x): x is { title: string; start: number; end: number } => Boolean(x))
    .sort((a, b) => a.start - b.start);

  const conflicts: Array<{ eventA: string; eventB: string; overlapStart: string; overlapEnd: string }> = [];
  for (let i = 0; i < timed.length; i += 1) {
    for (let j = i + 1; j < timed.length; j += 1) {
      if (timed[j].start >= timed[i].end) break;
      conflicts.push({
        eventA: timed[i].title,
        eventB: timed[j].title,
        overlapStart: new Date(Math.max(timed[i].start, timed[j].start)).toISOString(),
        overlapEnd: new Date(Math.min(timed[i].end, timed[j].end)).toISOString(),
      });
    }
  }
  return conflicts;
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export const IRREVERSIBLE_EXTERNAL_TOOLS = new Set([
  'gmail_send_message',
  'gmail_trash_message',
  'calendar_create_event',
  'calendar_update_event',
  'docs_create_document',
  'docs_edit_document',
  'sheets_create_spreadsheet',
  'sheets_update_range',
  'sheets_append_rows',
  'slides_create_presentation',
  'slides_edit_presentation',
  'gtasks_create_task',
  'gtasks_complete_task',
  'drive_create_folder',
  'drive_upload_file',
  'drive_move_file',
]);

export const TAINT_GUARDED_TOOLS = new Set([
  ...IRREVERSIBLE_EXTERNAL_TOOLS,
  'gmail_create_draft',
  'memory_propose',
  'skill_propose',
  'mcp_call_tool',
]);

export const FIREWALL_INSPECTED_TOOLS = new Set([
  'gmail_send_message',
  'gmail_create_draft',
  'gmail_list_messages',
  'gmail_read_message',
  'drive_search_files',
  'drive_create_folder',
  'drive_upload_file',
  'drive_download_file',
  'drive_move_file',
  'docs_create_document',
  'docs_read_document',
  'docs_edit_document',
  'sheets_create_spreadsheet',
  'sheets_read_range',
  'sheets_update_range',
  'sheets_append_rows',
  'slides_create_presentation',
  'slides_edit_presentation',
  'calendar_create_event',
  'calendar_update_event',
  'gtasks_create_task',
  'gtasks_complete_task',
  'contacts_search',
  'mcp_call_tool',
]);

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableSerialize(v)}`).join(',')}}`;
}

export function buildToolIdempotencyKey(toolName: string, args: Record<string, unknown>): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${toolName}:${stableSerialize(args)}`)
    .digest('hex')
    .slice(0, 24);
  return `idem_${toolName}_${hash}`;
}

export class ToolIdempotencyLedger {
  private entries = new Map<string, { executedAt: number; summary: string; inFlight: boolean }>();

  checkAndReserve(key: string, ttlMs = 120_000, nowMs = Date.now()): { duplicate: boolean; priorSummary?: string } {
    for (const [k, v] of this.entries.entries()) {
      if (nowMs - v.executedAt > ttlMs) this.entries.delete(k);
    }
    const existing = this.entries.get(key);
    if (existing) {
      return {
        duplicate: true,
        priorSummary: existing.inFlight ? 'em andamento neste ciclo' : existing.summary,
      };
    }
    // Reserve immediately to eliminate TOCTOU race condition on concurrent calls
    this.entries.set(key, { executedAt: nowMs, summary: 'reservado', inFlight: true });
    return { duplicate: false };
  }

  recordSuccess(key: string, summary: string, nowMs = Date.now()): void {
    this.entries.set(key, { executedAt: nowMs, summary, inFlight: false });
  }

  releaseFailure(key: string): void {
    const existing = this.entries.get(key);
    if (existing?.inFlight) {
      this.entries.delete(key);
    }
  }
}

// Per-tool sliding 1-hour counter for maxOperationsPerHour enforcement
const toolHourlyTimestamps = new Map<string, number[]>();

function countRecentToolOps(key: string, nowMs = Date.now()): number {
  const cutoff = nowMs - 3_600_000;
  const list = (toolHourlyTimestamps.get(key) || []).filter((t) => t >= cutoff);
  toolHourlyTimestamps.set(key, list);
  return list.length;
}

function recordToolOpTimestamp(key: string, nowMs = Date.now()): void {
  const cutoff = nowMs - 3_600_000;
  const list = (toolHourlyTimestamps.get(key) || []).filter((t) => t >= cutoff);
  list.push(nowMs);
  toolHourlyTimestamps.set(key, list);
}

export interface ToolExecutionContext {
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
  mcpServers: McpServerRecord[];
  googleAccessToken?: string;
  /** True when untrusted external content (Gmail/Drive/Calendar/MCP) was already ingested in this run */
  triggeredByExternalContent?: boolean;
  /** Optional per-run or shared idempotency ledger to prevent duplicate irreversible external calls */
  idempotencyLedger?: ToolIdempotencyLedger;
  /** Optional correlation runId for structured observability */
  runId?: string;
  /** Optional owner timezone (defaults to EPOCH_TIMEZONE or America/Sao_Paulo) */
  timezone?: string;
  /** True when owner explicitly approved confidential outbound data for this call */
  approvedByOwner?: boolean;
}

export interface ToolExecutionOutcome {
  status: 'executed' | 'awaiting_permission' | 'denied' | 'failed';
  toolId: string;
  operation: string;
  riskLevel: RiskLevel;
  summary: string;
  output?: string;
  durationMs?: number;
  idempotencyBlocked?: boolean;
  permissionRequest?: Record<string, unknown>;
  proposedMemory?: {
    category: string;
    title: string;
    content: string;
    sensitivity: string;
  };
  proposedSkill?: {
    name: string;
    description: string;
    markdown: string;
  };
  consumePermissionId?: string;
}

/**
 * Real Tool Execution Pipeline (Phase IV hardened):
 * 1. Resolve tool definition
 * 2. Enforce Idempotency Guard on irreversible external actions
 * 3. Enforce Privacy Firewall on outbound external tool arguments
 * 4. Enforce Zero Trust Permission Engine (with untrusted external content taint guard)
 * 5. Execute real Google API / MCP / Internal action (NEVER simulated) & record latency telemetry
 */
export async function executeRegisteredTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): Promise<ToolExecutionOutcome> {
  const startedAt = Date.now();
  const idemKey =
    ctx.idempotencyLedger && IRREVERSIBLE_EXTERNAL_TOOLS.has(toolName)
      ? buildToolIdempotencyKey(toolName, args)
      : null;
  const outcome = await executeRegisteredToolInner(toolName, args, ctx, idemKey);
  const durationMs = Date.now() - startedAt;
  outcome.durationMs = durationMs;

  recordObservabilityEvent({
    runId: ctx.runId,
    kind: outcome.idempotencyBlocked ? 'idempotency_block' : 'tool_call',
    label: `${outcome.toolId}:${outcome.operation}`,
    status:
      outcome.status === 'executed'
        ? 'ok'
        : outcome.status === 'awaiting_permission'
          ? 'awaiting_permission'
          : outcome.status === 'denied'
            ? 'blocked'
            : 'failed',
    durationMs,
    detail: outcome.summary,
  });

  if (idemKey && ctx.idempotencyLedger && !outcome.idempotencyBlocked) {
    if (outcome.status === 'executed') {
      ctx.idempotencyLedger.recordSuccess(idemKey, outcome.summary);
    } else {
      ctx.idempotencyLedger.releaseFailure(idemKey);
    }
  }
  if (outcome.status === 'executed') {
    recordToolOpTimestamp(`${outcome.toolId}:${outcome.operation}`);
  }

  return outcome;
}

function mapClassificationToSensitivity(cls: string): 'low' | 'medium' | 'high' {
  if (cls === 'secret' || cls === 'confidential' || cls === 'sensitive') return 'high';
  if (cls === 'personal') return 'medium';
  return 'low';
}

async function executeRegisteredToolInner(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
  idemKey: string | null
): Promise<ToolExecutionOutcome> {
  const def = findToolByName(toolName);
  if (!def) {
    return {
      status: 'failed',
      toolId: 'unknown',
      operation: toolName,
      riskLevel: 'high',
      summary: `Ferramenta desconhecida: ${toolName}.`,
    };
  }

  // 1. Idempotency Guard for irreversible external operations (atomic reserve)
  if (ctx.idempotencyLedger && idemKey) {
    const check = ctx.idempotencyLedger.checkAndReserve(idemKey);
    if (check.duplicate) {
      return {
        status: 'denied',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        idempotencyBlocked: true,
        summary: `Operação externa duplicada bloqueada por idempotência (ação idêntica já executada: ${check.priorSummary || 'concluída'}).`,
      };
    }
  }

  const recipient = typeof args.to === 'string' && args.to.trim() ? args.to.trim() : undefined;
  const recipientList = normalizeEmailAddressList(recipient);
  const firstEmail = recipientList[0];
  const domain =
    firstEmail && firstEmail.includes('@') ? firstEmail.split('@')[1].toLowerCase() : undefined;
  const folder =
    typeof args.folder === 'string'
      ? args.folder
      : typeof args.parentFolder === 'string'
        ? args.parentFolder
        : undefined;
  const serializedArgs = JSON.stringify(args);
  const fileSizeBytes = Buffer.byteLength(serializedArgs, 'utf8');
  const sensitivity = mapClassificationToSensitivity(classifyDataSensitivity(serializedArgs).classification);
  const recentOpsLastHour = countRecentToolOps(`${def.id}:${def.operation}`);
  const resource =
    recipient ||
    (typeof args.serverName === 'string' ? `${args.serverName}/${String(args.toolName || '')}` : undefined) ||
    (typeof args.title === 'string' ? args.title : undefined) ||
    (typeof args.query === 'string' ? args.query : undefined) ||
    '*';

  // 2. Zero Trust Permission Engine (with prompt-injection taint propagation)
  const isMutatingOrExternal =
    def.riskLevel === 'high' ||
    def.riskLevel === 'critical' ||
    TAINT_GUARDED_TOOLS.has(def.name);
  const triggeredByExternalContent = Boolean(ctx.triggeredByExternalContent && isMutatingOrExternal);
  if (triggeredByExternalContent) {
    incrementPromptInjectionGuardCount();
  }

  const permResult = evaluateToolPermission({
    emergencyStop: ctx.emergencyStop,
    permissions: ctx.permissions,
    policies: ctx.policies,
    context: {
      toolId: def.id,
      operation: def.operation,
      resource,
      purpose: `Execução solicitada pelo agente: ${def.description}`,
      dataAccessed: def.dataAccessed,
      possibleEffects: def.possibleEffects,
      dataDestination: def.dataDestination,
      riskLevel: def.riskLevel,
      recipient,
      domain,
      folder,
      fileSizeBytes,
      sensitivity,
      recentOpsLastHour,
      triggeredByExternalContent,
      timezone: ctx.timezone || process.env.EPOCH_TIMEZONE || 'America/Sao_Paulo',
    },
  });

  if (!permResult.allowed) {
    return {
      status: permResult.deniedPermanently ? 'denied' : 'awaiting_permission',
      toolId: def.id,
      operation: def.operation,
      riskLevel: def.riskLevel,
      summary: permResult.reason,
      permissionRequest: permResult.requestPayload,
    };
  }

  // 3. Privacy Firewall Pre-Execution Inspection for outbound tools
  if (FIREWALL_INSPECTED_TOOLS.has(def.name)) {
    const destType = def.category === 'mcp' ? 'mcp' : 'external_tool';
    const fw = evaluatePrivacyFirewall({
      content: serializedArgs,
      origin: 'agent_tool_call',
      purpose: def.description,
      destination: `${def.id}:${def.operation}:${resource}`,
      destinationType: destType,
      policies: ctx.policies,
    });
    if (!fw.allowed) {
      if (fw.action === 'block') {
        recordObservabilityEvent({
          runId: ctx.runId,
          kind: 'firewall_block',
          label: `${def.id}:${def.operation}`,
          status: 'blocked',
          detail: fw.reasons.join(' '),
        });
        return {
          status: 'denied',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: `Privacy Firewall bloqueou envio externo (${fw.classification}): ${fw.reasons.join(' ')}`,
        };
      }
      if (fw.action === 'require_approval' && !ctx.approvedByOwner) {
        recordObservabilityEvent({
          runId: ctx.runId,
          kind: 'firewall_block',
          label: `${def.id}:${def.operation}`,
          status: 'awaiting_permission',
          detail: fw.reasons.join(' '),
        });
        return {
          status: 'awaiting_permission',
          toolId: def.id,
          operation: def.operation,
          riskLevel: 'high',
          summary: `Privacy Firewall exige aprovação explícita (${fw.classification}): ${fw.reasons.join(' ')}`,
          permissionRequest: {
            toolId: def.id,
            operation: def.operation,
            resource,
            purpose: `[Privacy Firewall: dados ${fw.classification}] ${fw.reasons.join(' ')}`,
            dataAccessed: def.dataAccessed,
            possibleEffects: def.possibleEffects,
            dataDestination: def.dataDestination,
            riskLevel: 'high',
            requestedDuration: 'once',
            status: 'pending',
          },
        };
      }
    }
  }

  // ---- Internal Memory / Skill Proposals ----
  if (def.name === 'memory_propose') {
    const proposedMemory = {
      category: String(args.category || 'semantic'),
      title: String(args.title || 'Aprendizado'),
      content: String(args.content || ''),
      sensitivity: String(args.sensitivity || 'low'),
    };
    return {
      status: 'executed',
      toolId: def.id,
      operation: def.operation,
      riskLevel: def.riskLevel,
      summary: `Memória '${proposedMemory.title}' preparada para persistência.`,
      output: JSON.stringify({ status: 'queued_for_persistence', memory: proposedMemory }),
      proposedMemory,
      consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
    };
  }

  if (def.name === 'skill_propose') {
    const proposedSkill = {
      name: String(args.name || 'Nova Skill'),
      description: String(args.description || ''),
      markdown: String(args.markdown || ''),
    };
    return {
      status: 'executed',
      toolId: def.id,
      operation: def.operation,
      riskLevel: def.riskLevel,
      summary: `Skill '${proposedSkill.name}' proposta (sem herança automática de privilégios).`,
      output: JSON.stringify({ status: 'proposed', skill: proposedSkill.name }),
      proposedSkill,
      consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
    };
  }

  // ---- MCP Remote Tool Execution ----
  if (def.name === 'mcp_call_tool') {
    const serverName = String(args.serverName || '');
    const remoteTool = String(args.toolName || '');
    const server = ctx.mcpServers.find(
      (s) => s.enabled && s.name.toLowerCase() === serverName.toLowerCase()
    );
    if (!server) {
      return {
        status: 'failed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Servidor MCP '${serverName}' não encontrado ou desativado.`,
      };
    }
    if (server.transport === 'stdio_unavailable') {
      return {
        status: 'failed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Servidor MCP '${server.name}' requer transporte stdio em runtime isolado externo.`,
      };
    }
    let parsedArgs: Record<string, unknown> = {};
    if (typeof args.argumentsJson === 'string' && args.argumentsJson.trim()) {
      try {
        parsedArgs = JSON.parse(args.argumentsJson) as Record<string, unknown>;
      } catch {
        return {
          status: 'failed',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: 'argumentsJson inválido para ferramenta MCP.',
        };
      }
    }
    const mcpRes = await executeMcpTool(server.endpointUrl, remoteTool, parsedArgs);
    if (!mcpRes.ok) {
      return {
        status: 'failed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: mcpRes.error,
      };
    }
    return {
      status: 'executed',
      toolId: def.id,
      operation: def.operation,
      riskLevel: def.riskLevel,
      summary: `Ferramenta MCP '${remoteTool}' executada em '${server.name}'.`,
      output: mcpRes.output,
      consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
    };
  }

  // ---- Real Google Workspace REST API Calls (via Centralized Google Integration Layer) ----
  if (def.category === 'google_workspace') {
    const resolvedToken = await resolveGoogleAccessToken(ctx.googleAccessToken);
    if (!resolvedToken.token) {
      return {
        status: 'failed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary:
          resolvedToken.error ||
          `Integração Google (${def.id}) não conectada nesta sessão. Conecte o serviço na aba Integrações para autorizar o escopo OAuth incremental (${def.requiredOAuthScope}).`,
      };
    }

    const token = resolvedToken.token;
    const svcMeta = {
      serviceId: def.id as GoogleServiceId,
      requiredScope: def.requiredOAuthScope,
    };

    if (def.name === 'gmail_read_message') {
      const msgId = String(args.messageId || '').trim();
      if (!msgId) {
        return {
          status: 'failed',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: 'Informe o messageId da mensagem Gmail para leitura.',
        };
      }
      const res = await fetchGoogleApi(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      const payload = res.data.payload as Record<string, unknown> | undefined;
      const headers = Array.isArray(payload?.headers)
        ? (payload!.headers as Array<{ name: string; value: string }>)
        : [];
      const getH = (n: string) =>
        headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';
      const bodyText = extractGmailBodyText(payload).slice(0, 16_000);
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Mensagem '${getH('Subject') || msgId}' lida no Gmail.`,
        output: wrapUntrustedExternalData(
          'gmail',
          JSON.stringify(
            {
              id: msgId,
              threadId: res.data.threadId,
              subject: getH('Subject'),
              from: getH('From'),
              to: getH('To'),
              date: getH('Date'),
              snippet: res.data.snippet,
              body: bodyText,
            },
            null,
            2
          )
        ),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'gmail_list_messages') {
      const q = encodeURIComponent(String(args.query || 'in:inbox'));
      const max = Math.min(15, Math.max(1, Number(args.maxResults || 8)));
      const listRes = await fetchGoogleApi(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=${max}`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!listRes.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: listRes.error };
      }
      const msgs = Array.isArray(listRes.data.messages) ? (listRes.data.messages as Array<{ id: string }>) : [];
      const details = await Promise.all(
        msgs.slice(0, max).map(async (m) => {
          const d = await fetchGoogleApi(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
            token,
            {},
            def.timeoutMs,
            def.maxRetries,
            svcMeta
          );
          if (!d.ok) return { id: m.id, error: d.error };
          const headers = ((d.data.payload as { headers?: Array<{ name: string; value: string }> })?.headers || []);
          const getH = (n: string) =>
            headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';
          return {
            id: m.id,
            subject: getH('Subject'),
            from: getH('From'),
            date: getH('Date'),
            snippet: d.data.snippet,
          };
        })
      );
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `${details.length} mensagem(ns) lidas no Gmail.`,
        output: wrapUntrustedExternalData('gmail', JSON.stringify(details, null, 2)),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'gmail_create_draft' || def.name === 'gmail_send_message') {
      const recipientsClean = normalizeEmailAddressList(String(args.to || ''));
      if (recipientsClean.length === 0) {
        return {
          status: 'failed',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: 'Destinatário de e-mail inválido ou ausente.',
        };
      }
      const to = recipientsClean.join(', ');
      const subject = encodeRfc2047Subject(String(args.subject || ''));
      const body = String(args.body || '');
      const rawMime = `MIME-Version: 1.0\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`;
      const encoded = encodeBase64Url(rawMime);
      const endpoint =
        def.name === 'gmail_create_draft'
          ? 'https://gmail.googleapis.com/gmail/v1/users/me/drafts'
          : 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
      const payload =
        def.name === 'gmail_create_draft' ? { message: { raw: encoded } } : { raw: encoded };
      const res = await fetchGoogleApi(endpoint, token, {
        method: 'POST',
        body: JSON.stringify(payload),
      }, def.timeoutMs, def.maxRetries, svcMeta);
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: def.name === 'gmail_create_draft' ? `Rascunho criado para ${to}.` : `E-mail enviado para ${to}.`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'gmail_trash_message') {
      const id = encodeURIComponent(String(args.messageId || ''));
      const res = await fetchGoogleApi(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}/trash`,
        token,
        { method: 'POST' },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Mensagem ${id} movida para a lixeira.`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'drive_search_files') {
      const term = String(args.query || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const q = term ? `name contains '${term}' and trashed = false` : 'trashed = false';
      const size = Math.min(20, Math.max(1, Number(args.pageSize || 10)));
      const res = await fetchGoogleApi(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=${size}&fields=files(id,name,mimeType,modifiedTime,webViewLink)`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: 'Pesquisa concluída no Google Drive.',
        output: wrapUntrustedExternalData('drive', JSON.stringify(res.data, null, 2)),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'drive_create_folder') {
      const folderBody: Record<string, unknown> = {
        name: String(args.name || 'EPOCH Folder'),
        mimeType: 'application/vnd.google-apps.folder',
      };
      if (typeof args.parentFolderId === 'string' && args.parentFolderId.trim()) {
        folderBody.parents = [args.parentFolderId.trim()];
      }
      const res = await fetchGoogleApi(
        'https://www.googleapis.com/drive/v3/files',
        token,
        {
          method: 'POST',
          body: JSON.stringify(folderBody),
        },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Pasta '${String(args.name)}' criada no Google Drive.`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'drive_upload_file') {
      const fileName = String(args.name || '').trim();
      const content = String(args.content ?? '');
      const mimeType = String(args.mimeType || 'text/plain').trim() || 'text/plain';
      if (!fileName) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe o nome do arquivo para upload.' };
      }
      const metadata: Record<string, unknown> = { name: fileName, mimeType };
      if (typeof args.parentFolderId === 'string' && args.parentFolderId.trim()) {
        metadata.parents = [args.parentFolderId.trim()];
      }
      const boundary = `epoch_upload_${crypto.randomBytes(8).toString('hex')}`;
      const multipartBody =
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
        `${content}\r\n` +
        `--${boundary}--`;
      const res = await fetchGoogleApi(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
        token,
        {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: multipartBody,
        },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Arquivo '${fileName}' enviado ao Google Drive (ID: ${String(res.data.id || '')}).`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'drive_download_file') {
      const fileId = String(args.fileId || '').trim();
      if (!fileId) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe o fileId para download no Google Drive.' };
      }
      const metaRes = await fetchGoogleApi(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!metaRes.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: metaRes.error };
      }
      const fileMime = String(metaRes.data.mimeType || '');
      let downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
      if (fileMime === 'application/vnd.google-apps.document') {
        downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text%2Fplain`;
      } else if (fileMime === 'application/vnd.google-apps.spreadsheet') {
        downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text%2Fcsv`;
      } else if (fileMime === 'application/vnd.google-apps.presentation') {
        downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text%2Fplain`;
      }
      const contentRes = await fetchGoogleApi(
        downloadUrl,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        { ...svcMeta, expectText: true }
      );
      if (!contentRes.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: contentRes.error };
      }
      const textContent = (contentRes.text || '').slice(0, 100_000);
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Arquivo '${String(metaRes.data.name || fileId)}' lido do Google Drive (${textContent.length} caracteres).`,
        output: wrapUntrustedExternalData(
          'drive',
          JSON.stringify({ id: fileId, name: metaRes.data.name, mimeType: fileMime, content: textContent }, null, 2)
        ),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'drive_move_file') {
      const fileId = String(args.fileId || '').trim();
      const destId = String(args.destinationFolderId || '').trim();
      if (!fileId || !destId) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe fileId e destinationFolderId para mover o arquivo.' };
      }
      const currentRes = await fetchGoogleApi(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,parents`,
        token,
        {},
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!currentRes.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: currentRes.error };
      }
      const prevParents = Array.isArray(currentRes.data.parents)
        ? (currentRes.data.parents as string[]).join(',')
        : '';
      const queryParams = new URLSearchParams({
        addParents: destId,
        fields: 'id,name,parents',
      });
      if (prevParents) queryParams.set('removeParents', prevParents);
      const moveRes = await fetchGoogleApi(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${queryParams.toString()}`,
        token,
        { method: 'PATCH', body: JSON.stringify({}) },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!moveRes.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: moveRes.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Arquivo '${String(moveRes.data.name || fileId)}' movido para pasta ${destId}.`,
        output: JSON.stringify(moveRes.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'docs_create_document') {
      const res = await fetchGoogleApi(
        'https://docs.googleapis.com/v1/documents',
        token,
        { method: 'POST', body: JSON.stringify({ title: String(args.title || 'Documento EPOCH') }) },
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      const docId = String(res.data.documentId || '');
      let contentWarning: string | undefined;
      if (docId && typeof args.content === 'string' && args.content.trim()) {
        const writeRes = await fetchGoogleApi(
          `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}:batchUpdate`,
          token,
          {
            method: 'POST',
            body: JSON.stringify({
              requests: [{ insertText: { location: { index: 1 }, text: args.content } }],
            }),
          },
          def.timeoutMs,
          0,
          svcMeta
        );
        if (!writeRes.ok) {
          contentWarning = `Documento criado (${docId}), mas falha ao inserir conteúdo: ${writeRes.error}`;
          return {
            status: 'failed',
            toolId: def.id,
            operation: def.operation,
            riskLevel: def.riskLevel,
            summary: contentWarning,
            output: JSON.stringify({ documentId: docId, title: args.title, contentError: writeRes.error }),
            consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
          };
        }
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Google Doc '${String(args.title)}' criado.`,
        output: JSON.stringify({ documentId: docId, title: args.title }),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'docs_read_document') {
      const documentId = String(args.documentId || '').trim();
      if (!documentId) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe documentId para leitura no Google Docs.' };
      }
      const res = await fetchGoogleApi(
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      const plainText = extractGoogleDocPlainText(res.data).slice(0, 32_000);
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Google Doc '${String(res.data.title || documentId)}' lido (${plainText.length} caracteres).`,
        output: wrapUntrustedExternalData(
          'docs',
          JSON.stringify({ documentId, title: res.data.title, content: plainText }, null, 2)
        ),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'docs_edit_document') {
      const documentId = String(args.documentId || '').trim();
      const appendText = typeof args.appendText === 'string' ? args.appendText : '';
      const findText = typeof args.findText === 'string' ? args.findText : '';
      const replaceWith = typeof args.replaceWith === 'string' ? args.replaceWith : '';
      if (!documentId || (!appendText && !findText)) {
        return {
          status: 'failed',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: 'Informe documentId e appendText ou findText para editar o Google Doc.',
        };
      }
      const requests: Array<Record<string, unknown>> = [];
      if (findText) {
        requests.push({
          replaceAllText: {
            containsText: { text: findText, matchCase: false },
            replaceText: replaceWith,
          },
        });
      }
      if (appendText) {
        requests.push({
          insertText: {
            endOfSegmentLocation: {},
            text: `\n${appendText}`,
          },
        });
      }
      const res = await fetchGoogleApi(
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
        token,
        { method: 'POST', body: JSON.stringify({ requests }) },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Google Doc (${documentId}) atualizado com ${requests.length} alteração(ões).`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'sheets_create_spreadsheet') {
      const res = await fetchGoogleApi(
        'https://sheets.googleapis.com/v4/spreadsheets',
        token,
        {
          method: 'POST',
          body: JSON.stringify({ properties: { title: String(args.title || 'Planilha EPOCH') } }),
        },
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      const sheetId = String(res.data.spreadsheetId || '');
      if (sheetId && Array.isArray(args.rows) && args.rows.length > 0) {
        // Use RAW to neutralize spreadsheet formula injection (=IMPORTDATA, =HYPERLINK, etc.)
        const appendRes = await fetchGoogleApi(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/A1:append?valueInputOption=RAW`,
          token,
          { method: 'POST', body: JSON.stringify({ values: args.rows }) },
          def.timeoutMs,
          0,
          svcMeta
        );
        if (!appendRes.ok) {
          return {
            status: 'failed',
            toolId: def.id,
            operation: def.operation,
            riskLevel: def.riskLevel,
            summary: `Planilha criada (${sheetId}), mas falha ao gravar linhas: ${appendRes.error}`,
            output: JSON.stringify({ spreadsheetId: sheetId, url: res.data.spreadsheetUrl, appendError: appendRes.error }),
            consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
          };
        }
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Planilha '${String(args.title)}' criada no Google Sheets.`,
        output: JSON.stringify({ spreadsheetId: sheetId, url: res.data.spreadsheetUrl }),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'sheets_read_range') {
      const spreadsheetId = String(args.spreadsheetId || '').trim();
      const range = String(args.range || 'A1:Z50').trim();
      if (!spreadsheetId) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe spreadsheetId para leitura no Google Sheets.' };
      }
      const res = await fetchGoogleApi(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      const values = Array.isArray(res.data.values) ? res.data.values : [];
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `${values.length} linha(s) lidas do intervalo '${range}' no Google Sheets.`,
        output: wrapUntrustedExternalData('sheets', JSON.stringify(res.data, null, 2)),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'sheets_update_range' || def.name === 'sheets_append_rows') {
      const spreadsheetId = String(args.spreadsheetId || '').trim();
      const range = String(args.range || 'A1').trim();
      const rows = Array.isArray(args.rows) ? args.rows : [];
      if (!spreadsheetId || rows.length === 0) {
        return {
          status: 'failed',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: 'Informe spreadsheetId e uma matriz não vazia de rows.',
        };
      }
      const isAppend = def.name === 'sheets_append_rows';
      const url = isAppend
        ? `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW`
        : `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`;
      const res = await fetchGoogleApi(
        url,
        token,
        { method: isAppend ? 'POST' : 'PUT', body: JSON.stringify({ values: rows }) },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: isAppend
          ? `${rows.length} linha(s) anexadas ao Google Sheets (${range}).`
          : `Intervalo '${range}' atualizado no Google Sheets (${rows.length} linha(s)).`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'slides_create_presentation') {
      const res = await fetchGoogleApi(
        'https://slides.googleapis.com/v1/presentations',
        token,
        { method: 'POST', body: JSON.stringify({ title: String(args.title || 'Apresentação EPOCH') }) },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Apresentação '${String(args.title)}' criada no Google Slides.`,
        output: JSON.stringify({ presentationId: res.data.presentationId }),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'slides_edit_presentation') {
      const presentationId = String(args.presentationId || '').trim();
      const newSlideTitle = typeof args.newSlideTitle === 'string' ? args.newSlideTitle.trim() : '';
      const newSlideBody = typeof args.newSlideBody === 'string' ? args.newSlideBody.trim() : '';
      const findText = typeof args.findText === 'string' ? args.findText : '';
      const replaceWith = typeof args.replaceWith === 'string' ? args.replaceWith : '';
      if (!presentationId || (!newSlideTitle && !newSlideBody && !findText)) {
        return {
          status: 'failed',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: 'Informe presentationId e newSlideTitle/newSlideBody ou findText para editar no Google Slides.',
        };
      }
      const requests: Array<Record<string, unknown>> = [];
      if (findText) {
        requests.push({
          replaceAllText: {
            containsText: { text: findText, matchCase: false },
            replaceText: replaceWith,
          },
        });
      }
      if (newSlideTitle || newSlideBody) {
        const suffix = crypto.randomBytes(4).toString('hex');
        const slideId = `epoch_slide_${suffix}`;
        const titleBoxId = `epoch_title_${suffix}`;
        const bodyBoxId = `epoch_body_${suffix}`;
        requests.push({
          createSlide: {
            objectId: slideId,
            slideLayoutReference: { predefinedLayout: 'TITLE_AND_BODY' },
            placeholderIdMappings: [
              { layoutPlaceholder: { type: 'TITLE', index: 0 }, objectId: titleBoxId },
              { layoutPlaceholder: { type: 'BODY', index: 0 }, objectId: bodyBoxId },
            ],
          },
        });
        if (newSlideTitle) {
          requests.push({ insertText: { objectId: titleBoxId, text: newSlideTitle } });
        }
        if (newSlideBody) {
          requests.push({ insertText: { objectId: bodyBoxId, text: newSlideBody } });
        }
      }
      const res = await fetchGoogleApi(
        `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(presentationId)}:batchUpdate`,
        token,
        { method: 'POST', body: JSON.stringify({ requests }) },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Apresentação (${presentationId}) atualizada no Google Slides.`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'calendar_list_events') {
      const days = Math.min(30, Math.max(1, Number(args.daysAhead || 7)));
      const now = new Date();
      const until = new Date(now.getTime() + days * 86_400_000);
      const res = await fetchGoogleApi(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(now.toISOString())}&timeMax=${encodeURIComponent(until.toISOString())}&singleEvents=true&orderBy=startTime&maxResults=25`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      const items = Array.isArray(res.data.items) ? (res.data.items as Array<Record<string, unknown>>) : [];
      const conflicts = detectCalendarConflicts(items);
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary:
          conflicts.length > 0
            ? `${items.length} evento(s) consultados nos próximos ${days} dias (${conflicts.length} conflito(s) de horário detectado(s)).`
            : `${items.length} evento(s) consultados nos próximos ${days} dias (sem conflitos).`,
        output: wrapUntrustedExternalData('calendar', JSON.stringify({ events: items, conflicts }, null, 2)),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'calendar_create_event') {
      const startIso = String(args.startIso || '');
      const endIso = String(args.endIso || '');
      const startMs = Date.parse(startIso);
      const endMs = Date.parse(endIso);
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
        return {
          status: 'failed',
          toolId: def.id,
          operation: def.operation,
          riskLevel: def.riskLevel,
          summary: 'Datas startIso/endIso inválidas ou intervalo negativo para criação do evento.',
        };
      }
      const res = await fetchGoogleApi(
        'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            summary: String(args.summary || 'Evento EPOCH'),
            description: typeof args.description === 'string' ? args.description : undefined,
            start: { dateTime: new Date(startMs).toISOString() },
            end: { dateTime: new Date(endMs).toISOString() },
          }),
        },
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Evento '${String(args.summary)}' criado no Google Calendar.`,
        output: JSON.stringify({ id: res.data.id, htmlLink: res.data.htmlLink }),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'calendar_update_event') {
      const eventId = String(args.eventId || '').trim();
      if (!eventId) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe eventId para atualizar o evento no Google Calendar.' };
      }
      const patchBody: Record<string, unknown> = {};
      if (typeof args.summary === 'string' && args.summary.trim()) patchBody.summary = args.summary.trim();
      if (typeof args.description === 'string') patchBody.description = args.description;
      if (typeof args.startIso === 'string' && args.startIso.trim()) {
        const startMs = Date.parse(args.startIso);
        if (Number.isNaN(startMs)) {
          return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'startIso inválido para atualização do evento.' };
        }
        patchBody.start = { dateTime: new Date(startMs).toISOString() };
      }
      if (typeof args.endIso === 'string' && args.endIso.trim()) {
        const endMs = Date.parse(args.endIso);
        if (Number.isNaN(endMs)) {
          return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'endIso inválido para atualização do evento.' };
        }
        patchBody.end = { dateTime: new Date(endMs).toISOString() };
      }
      if (Object.keys(patchBody).length === 0) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe ao menos um campo (summary, description, startIso ou endIso) para atualizar.' };
      }
      const res = await fetchGoogleApi(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
        token,
        { method: 'PATCH', body: JSON.stringify(patchBody) },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Evento (${eventId}) atualizado no Google Calendar.`,
        output: JSON.stringify({ id: res.data.id, summary: res.data.summary, htmlLink: res.data.htmlLink }),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'gtasks_list_tasks') {
      const res = await fetchGoogleApi(
        `https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?showCompleted=${Boolean(args.showCompleted)}`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: 'Lista do Google Tasks consultada.',
        output: wrapUntrustedExternalData('gtasks', JSON.stringify(res.data.items || [], null, 2)),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'gtasks_create_task') {
      const res = await fetchGoogleApi(
        'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            title: String(args.title || 'Tarefa EPOCH'),
            notes: typeof args.notes === 'string' ? args.notes : undefined,
            due: typeof args.dueIso === 'string' ? args.dueIso : undefined,
          }),
        },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Tarefa '${String(args.title)}' criada no Google Tasks.`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'gtasks_complete_task') {
      const taskId = String(args.taskId || '').trim();
      if (!taskId) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: 'Informe taskId para concluir a tarefa no Google Tasks.' };
      }
      const res = await fetchGoogleApi(
        `https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/${encodeURIComponent(taskId)}`,
        token,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'completed',
            completed: new Date().toISOString(),
          }),
        },
        def.timeoutMs,
        0,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: `Tarefa (${taskId}) marcada como concluída no Google Tasks.`,
        output: JSON.stringify(res.data),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }

    if (def.name === 'contacts_search') {
      const q = encodeURIComponent(String(args.query || ''));
      const res = await fetchGoogleApi(
        `https://people.googleapis.com/v1/people:searchContacts?query=${q}&readMask=names,emailAddresses,phoneNumbers`,
        token,
        {},
        def.timeoutMs,
        def.maxRetries,
        svcMeta
      );
      if (!res.ok) {
        return { status: 'failed', toolId: def.id, operation: def.operation, riskLevel: def.riskLevel, summary: res.error };
      }
      return {
        status: 'executed',
        toolId: def.id,
        operation: def.operation,
        riskLevel: def.riskLevel,
        summary: 'Pesquisa de contatos concluída.',
        output: wrapUntrustedExternalData('contacts', JSON.stringify(res.data.results || [], null, 2)),
        consumePermissionId: permResult.consumeOnce ? permResult.matchedPermissionId : undefined,
      };
    }
  }

  return {
    status: 'failed',
    toolId: def.id,
    operation: def.operation,
    riskLevel: def.riskLevel,
    summary: `Operação não suportada para ${def.name}.`,
  };
}
