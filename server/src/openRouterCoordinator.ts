import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import type { AgentStateStore } from './agentStateStore.js';
import {
  type CivilComplaintRecord,
  type CivilComplaintWorkbookData,
  parseCivilComplaintWorkbook,
} from './civilComplaintWorkbook.js';
import { LAYOUT_FILE_DIR } from './constants.js';
import type { AgentState } from './types.js';

type GoalStatus = 'planning' | 'working' | 'review' | 'approved' | 'rejected' | 'failed';
type TaskStatus = 'queued' | 'working' | 'done' | 'failed';

export interface OpenRouterTask {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  agentId: number;
  result?: string;
  error?: string;
}

export interface OpenRouterGoal {
  id: string;
  prompt: string;
  model: string;
  status: GoalStatus;
  createdAt: string;
  tasks: OpenRouterTask[];
  kind?: 'general' | 'civil-complaint';
  sourceFileName?: string;
  recordCount?: number;
  totalRecordCount?: number;
  summary?: string;
  error?: string;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface ChatResponse {
  choices?: Array<{ message?: ChatMessage }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_MODEL = process.env['OPENROUTER_MODEL'] ?? 'openai/gpt-4.1-mini';
const MAX_TOOL_ROUNDS = 8;

interface WorkerRunOptions {
  system: string;
  input: string;
  requestOptions?: Record<string, unknown>;
}

export class OpenRouterCoordinator {
  private activeGoal: OpenRouterGoal | null = null;
  private isStarting = false;
  private readonly statePath = path.join(os.homedir(), LAYOUT_FILE_DIR, 'openrouter-goal.json');

  constructor(
    private readonly store: AgentStateStore,
    private readonly cwd: string,
  ) {
    this.load();
  }

  get configured(): boolean {
    return Boolean(process.env['OPENROUTER_API_KEY']);
  }

  get defaultModel(): string {
    return DEFAULT_MODEL;
  }

  get snapshot(): OpenRouterGoal | null {
    return this.activeGoal;
  }

  async start(prompt: string, model = DEFAULT_MODEL, workerCount = 2): Promise<void> {
    if (!this.configured) throw new Error('OPENROUTER_API_KEY 환경변수가 설정되지 않았습니다.');
    if (this.activeGoal && ['planning', 'working'].includes(this.activeGoal.status)) {
      throw new Error('이미 실행 중인 목표가 있습니다.');
    }

    const goal: OpenRouterGoal = {
      id: crypto.randomUUID(),
      prompt,
      model,
      status: 'planning',
      createdAt: new Date().toISOString(),
      tasks: [],
      kind: 'general',
    };
    this.activeGoal = goal;
    this.publish();

    try {
      const taskSpecs = await this.plan(prompt, model, Math.max(2, Math.min(4, workerCount)));
      goal.tasks = taskSpecs.map((task, index) => ({
        id: `task-${index + 1}`,
        title: task.title,
        description: task.description,
        status: 'queued',
        agentId: this.createAgent(task.title),
      }));
      goal.status = 'working';
      this.publish();
      await Promise.all(goal.tasks.map((task) => this.runWorker(goal, task)));
      if (goal.tasks.some((task) => task.status === 'failed')) {
        goal.status = 'failed';
      } else {
        goal.summary = await this.summarize(goal);
        goal.status = 'review';
      }
      this.publish();
    } catch (error) {
      goal.status = 'failed';
      goal.error = error instanceof Error ? error.message : String(error);
      this.publish();
    }
  }

  async startCivilComplaintWorkbook(options: {
    fileName: string;
    fileBase64: string;
    model?: string;
    recordLimit?: number;
    instruction?: string;
  }): Promise<void> {
    if (!this.configured) throw new Error('OPENROUTER_API_KEY 환경변수가 설정되지 않았습니다.');
    if (
      this.isStarting ||
      (this.activeGoal && ['planning', 'working'].includes(this.activeGoal.status))
    ) {
      throw new Error('이미 실행 중인 목표가 있습니다.');
    }

    const model = options.model?.trim() || DEFAULT_MODEL;
    this.isStarting = true;
    let workbookData: CivilComplaintWorkbookData;
    try {
      workbookData = await parseCivilComplaintWorkbook(
        options.fileName,
        options.fileBase64,
        options.recordLimit,
      );
    } finally {
      this.isStarting = false;
    }
    this.clearOpenRouterAgents();

    const goal: OpenRouterGoal = {
      id: crypto.randomUUID(),
      prompt: `${options.fileName} 민원 ${workbookData.records.length}건 병렬 분석`,
      model,
      status: 'planning',
      createdAt: new Date().toISOString(),
      kind: 'civil-complaint',
      sourceFileName: options.fileName,
      recordCount: workbookData.records.length,
      totalRecordCount: workbookData.totalRecords,
      tasks: CIVIL_COMPLAINT_ROLES.map((role, index) => ({
        id: `civil-task-${index + 1}`,
        title: role.title,
        description: role.description,
        status: 'queued',
        agentId: this.createAgent(role.title),
      })),
    };
    this.activeGoal = goal;
    this.publish();

    const complaintPayload = formatComplaintRecords(workbookData.records);
    const sharedContext = [
      `파일: ${options.fileName}`,
      `시트: ${workbookData.sheetName}`,
      `전체 ${workbookData.totalRecords}건 중 ${workbookData.records.length}건 처리`,
      options.instruction?.trim() ? `사용자 지침: ${options.instruction.trim()}` : '',
      `민원 데이터:\n${complaintPayload}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    goal.status = 'working';
    this.publish();
    try {
      await Promise.all(
        goal.tasks.map((task, index) => {
          const role = CIVIL_COMPLAINT_ROLES[index];
          return this.runWorker(goal, task, {
            system: role.system,
            input: sharedContext,
            requestOptions: role.webSearch
              ? { tools: [OPENROUTER_WEB_SEARCH], tool_choice: 'auto' }
              : {},
          });
        }),
      );
      if (goal.tasks.some((task) => task.status === 'failed')) {
        goal.status = 'failed';
      } else {
        goal.summary = await this.summarizeCivilComplaints(goal);
        goal.status = 'review';
      }
      this.publish();
    } catch (error) {
      goal.status = 'failed';
      goal.error = error instanceof Error ? error.message : String(error);
      this.publish();
    }
  }

  decide(decision: 'approved' | 'rejected'): void {
    if (!this.activeGoal || this.activeGoal.status !== 'review') return;
    this.activeGoal.status = decision;
    this.publish();
  }

  private async plan(
    prompt: string,
    model: string,
    workerCount: number,
  ): Promise<Array<{ title: string; description: string }>> {
    const response = await this.complete(
      model,
      [
        {
          role: 'system',
          content:
            'You coordinate parallel software-analysis workers. Split the user goal into independent, non-overlapping tasks. Return JSON only: {"tasks":[{"title":"...","description":"..."}]}. Create exactly the requested number of tasks. Workers can inspect files but cannot edit them, so ask for concrete findings, proposed changes, and tests.',
        },
        {
          role: 'user',
          content: `Project: ${this.cwd}\nWorkers: ${workerCount}\nGoal: ${prompt}`,
        },
      ],
      { response_format: { type: 'json_object' } },
    );
    const content = response.choices?.[0]?.message?.content;
    if (!content) throw new Error('OpenRouter planner가 빈 응답을 반환했습니다.');
    const parsed = JSON.parse(content) as {
      tasks?: Array<{ title?: string; description?: string }>;
    };
    const tasks = (parsed.tasks ?? []).slice(0, workerCount).map((task, index) => ({
      title: task.title?.trim() || `Worker ${index + 1}`,
      description: task.description?.trim() || prompt,
    }));
    if (tasks.length !== workerCount)
      throw new Error('Planner가 요청한 worker 수만큼 작업을 만들지 못했습니다.');
    return tasks;
  }

  private async runWorker(
    goal: OpenRouterGoal,
    task: OpenRouterTask,
    options?: WorkerRunOptions,
  ): Promise<void> {
    task.status = 'working';
    const toolId = `openrouter-${task.id}`;
    this.store.broadcast({
      type: 'agentToolStart',
      id: task.agentId,
      toolId,
      toolName: 'search_files',
      status: task.title,
    });
    this.store.broadcast({ type: 'agentStatus', id: task.agentId, status: 'active' });
    this.publish();

    try {
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content:
            options?.system ??
            'You are a software worker in a parallel team. Inspect the local project with the provided read-only tools. Do not invent file contents. Return a concise report with findings, exact file paths, proposed changes, tests, risks, and any message useful to other workers.',
        },
        {
          role: 'user',
          content:
            options?.input ?? `Overall goal: ${goal.prompt}\nYour assignment: ${task.description}`,
        },
      ];
      let response: ChatResponse | undefined;
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        response = await this.complete(
          goal.model,
          messages,
          options?.requestOptions ?? { tools: FILE_TOOLS, tool_choice: 'auto' },
        );
        const message = response.choices?.[0]?.message;
        if (!message) throw new Error('OpenRouter worker가 빈 응답을 반환했습니다.');
        messages.push(message);
        if (!message.tool_calls?.length) break;
        for (const call of message.tool_calls) {
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: this.executeTool(call),
          });
        }
      }
      const content = response?.choices?.[0]?.message?.content;
      if (!content) throw new Error('Worker가 최종 보고서를 만들지 못했습니다.');
      task.result = content;
      task.status = 'done';
      const usage = response?.usage;
      if (usage) {
        this.store.broadcast({
          type: 'agentTokenUsage',
          id: task.agentId,
          inputTokens: usage.prompt_tokens ?? 0,
          outputTokens: usage.completion_tokens ?? 0,
        });
      }
    } catch (error) {
      task.status = 'failed';
      task.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.store.broadcast({ type: 'agentToolDone', id: task.agentId, toolId });
      this.store.broadcast({
        type: 'agentStatus',
        id: task.agentId,
        status: 'waiting',
        awaitingInput: false,
      });
      this.publish();
    }
  }

  private async summarize(goal: OpenRouterGoal): Promise<string> {
    const reports = goal.tasks
      .map((task) => `## ${task.title}\n${task.result ?? 'No result'}`)
      .join('\n\n');
    const response = await this.complete(goal.model, [
      {
        role: 'system',
        content:
          'You are the coordinator. Merge parallel worker reports into one concise human review packet. Include agreements, conflicts, recommended implementation order, tests, risks, and unresolved questions. Do not claim files were edited.',
      },
      { role: 'user', content: `Goal: ${goal.prompt}\n\n${reports}` },
    ]);
    return response.choices?.[0]?.message?.content ?? reports;
  }

  private async summarizeCivilComplaints(goal: OpenRouterGoal): Promise<string> {
    const reports = goal.tasks
      .map((task) => `## ${task.title}\n${task.result ?? '결과 없음'}`)
      .join('\n\n');
    const response = await this.complete(goal.model, [
      {
        role: 'system',
        content:
          '당신은 대한민국 공공기관 민원 답변 총괄자다. 네 병렬 보고서를 신청번호별로 교차 검증해 최종 검토안을 작성하라. 각 민원마다 ①유형 ②확인된 법령·행정 근거와 공식 URL ③답변 초안 ④검수 결과·불확실성·담당자 확인사항을 포함하라. 법령의 조문, 시행일, 과거 사례를 확인하지 못했으면 확인 필요라고 명시하고 추측하지 마라. 민원인의 감정에는 공감하되 위법 여부나 기관 책임을 단정하지 마라. 이 결과는 담당자 승인 전 초안임을 분명히 하라.',
      },
      {
        role: 'user',
        content: `분석 목표: ${goal.prompt}\n\n병렬 보고서:\n${reports}`,
      },
    ]);
    return response.choices?.[0]?.message?.content ?? reports;
  }

  private clearOpenRouterAgents(): void {
    for (const [id, agent] of [...this.store]) {
      if (agent.providerId === 'openrouter') this.store.delete(id);
    }
  }

  private createAgent(label: string): number {
    const id = this.store.nextAgentId.current++;
    const state: AgentState = {
      id,
      sessionId: crypto.randomUUID(),
      isExternal: false,
      providerId: 'openrouter',
      projectDir: this.cwd,
      jsonlFile: '',
      fileOffset: 0,
      lineBuffer: '',
      activeToolIds: new Set(),
      activeToolStatuses: new Map(),
      activeToolNames: new Map(),
      activeSubagentToolIds: new Map(),
      activeSubagentToolNames: new Map(),
      backgroundAgentToolIds: new Set(),
      isWaiting: false,
      permissionSent: false,
      hadToolsInTurn: false,
      lastDataAt: Date.now(),
      linesProcessed: 0,
      seenUnknownRecordTypes: new Set(),
      hookDelivered: false,
      hooksOnly: true,
      inputTokens: 0,
      outputTokens: 0,
      folderName: label,
    };
    this.store.set(id, state);
    return id;
  }

  private executeTool(call: ToolCall): string {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(call.function.arguments) as Record<string, unknown>;
    } catch {
      return 'Invalid JSON arguments';
    }
    try {
      if (call.function.name === 'list_files') return this.listFiles(String(args.path ?? '.'));
      if (call.function.name === 'read_file') return this.readFile(String(args.path ?? ''));
      if (call.function.name === 'search_files') return this.searchFiles(String(args.query ?? ''));
      return `Unknown tool: ${call.function.name}`;
    } catch (error) {
      return `Tool error: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  private resolveSafe(relativePath: string): string {
    const resolved = path.resolve(this.cwd, relativePath);
    const root = path.resolve(this.cwd) + path.sep;
    if (resolved !== path.resolve(this.cwd) && !resolved.startsWith(root)) {
      throw new Error('Project directory 밖의 경로는 읽을 수 없습니다.');
    }
    return resolved;
  }

  private listFiles(relativePath: string): string {
    const root = this.resolveSafe(relativePath);
    const output: string[] = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 4 || output.length >= 500) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['.git', 'node_modules', 'dist', 'coverage'].includes(entry.name)) continue;
        const full = path.join(dir, entry.name);
        output.push(path.relative(this.cwd, full) + (entry.isDirectory() ? '/' : ''));
        if (entry.isDirectory()) walk(full, depth + 1);
        if (output.length >= 500) break;
      }
    };
    walk(root, 0);
    return output.join('\n').slice(0, 30_000);
  }

  private readFile(relativePath: string): string {
    const filePath = this.resolveSafe(relativePath);
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) throw new Error('File path가 아닙니다.');
    if (stat.size > 200_000) throw new Error('파일이 너무 큽니다 (200KB 제한).');
    return fs.readFileSync(filePath, 'utf8').slice(0, 30_000);
  }

  private searchFiles(query: string): string {
    if (!query.trim()) return 'Search query is empty';
    const matches: string[] = [];
    for (const relative of this.listFiles('.').split('\n')) {
      if (!relative || relative.endsWith('/')) continue;
      const full = this.resolveSafe(relative);
      try {
        if (fs.statSync(full).size > 200_000) continue;
        const lines = fs.readFileSync(full, 'utf8').split('\n');
        lines.forEach((line, index) => {
          if (matches.length < 200 && line.toLowerCase().includes(query.toLowerCase())) {
            matches.push(`${relative}:${index + 1}: ${line.trim()}`);
          }
        });
      } catch {
        // Ignore binary and unreadable files.
      }
      if (matches.length >= 200) break;
    }
    return matches.join('\n').slice(0, 30_000) || 'No matches';
  }

  private async complete(
    model: string,
    messages: ChatMessage[],
    extra: Record<string, unknown> = {},
  ): Promise<ChatResponse> {
    const response = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env['OPENROUTER_API_KEY']}`,
        'Content-Type': 'application/json',
        'X-OpenRouter-Title': 'Pixel Agents',
      },
      body: JSON.stringify({ model, messages, ...extra }),
    });
    const body = (await response.json()) as ChatResponse;
    if (!response.ok) throw new Error(body.error?.message ?? `OpenRouter HTTP ${response.status}`);
    return body;
  }

  private publish(): void {
    this.persist();
    this.store.broadcast({ type: 'parallelGoalSnapshot', goal: this.activeGoal });
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(this.statePath, JSON.stringify(this.activeGoal, null, 2), { mode: 0o600 });
    } catch (error) {
      console.error('[Pixel Agents] Failed to persist OpenRouter goal:', error);
    }
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.statePath)) return;
      this.activeGoal = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as OpenRouterGoal;
      if (this.activeGoal && ['planning', 'working'].includes(this.activeGoal.status)) {
        this.activeGoal.status = 'failed';
        this.activeGoal.error = '서버 재시작으로 실행이 중단되었습니다.';
      }
    } catch {
      this.activeGoal = null;
    }
  }
}

const FILE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List project files recursively from a relative directory.',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 project file by relative path.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Search text across project files.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  },
] as const;

const OPENROUTER_WEB_SEARCH = {
  type: 'openrouter:web_search',
  parameters: {
    max_results: 8,
    max_total_results: 12,
    search_context_size: 'low',
  },
};

const CIVIL_COMPLAINT_ROLES = [
  {
    title: '민원 유형 분류',
    description: '민원별 유형, 세부 유형, 담당 부서, 긴급도와 핵심 쟁점을 분류합니다.',
    webSearch: false,
    system:
      '당신은 대한민국 공공기관 민원 분류 담당자다. 입력된 모든 민원을 신청번호별로 분류하라. 각 항목에 대분류, 세부분류, 예상 담당기관/부서, 긴급도, 민원인의 핵심 요구, 추가로 필요한 사실을 작성하라. 공격적 표현이 있어도 내용과 위험을 분리해서 중립적으로 판단하라. 표 형식의 한국어로 답하라.',
  },
  {
    title: '법령·과거 근거 조사',
    description: '관련 법령, 행정규칙, 공식 지침과 과거 근거를 조사합니다.',
    webSearch: true,
    system:
      '당신은 대한민국 행정 법령 조사 담당자다. 입력된 모든 민원에 대해 현재 유효한 법령, 시행령, 시행규칙, 행정규칙, 공식 업무지침과 공개된 과거 유권해석을 조사하라. 국가법령정보센터(law.go.kr), 정부·공공기관 공식 도메인을 우선하고, 각 근거에 정확한 명칭·조문·확인일·원문 URL을 붙여라. 블로그나 카페를 법적 근거로 사용하지 마라. 효력 여부나 최신성을 확인하지 못한 자료는 미확인으로 표시하고 결론을 추측하지 마라. 신청번호별 한국어 보고서로 답하라.',
  },
  {
    title: '근거 답변·초안 작성',
    description: '민원 요지를 반영한 담당자 검토용 답변 초안을 작성합니다.',
    webSearch: false,
    system:
      '당신은 대한민국 공공기관 민원 답변 작성자다. 입력된 모든 민원에 대해 신청번호별 담당자 검토용 초안을 작성하라. 인사말, 민원 요지, 답변, 필요한 후속 절차, 문의처 자리표시자를 포함하라. 제공된 사실만 사용하고 법령 조문을 확신할 수 없으면 [근거 확인 필요]라고 표시하라. 민원인의 감정에는 정중히 공감하되 기관의 위법·과실이나 개인의 권리를 근거 없이 단정하지 마라. 간결하고 공적인 한국어 문체를 사용하라.',
  },
  {
    title: '말투·정확성 검수',
    description: '정확성 위험, 누락 정보, 표현과 개인정보 문제를 독립 검수합니다.',
    webSearch: true,
    system:
      '당신은 대한민국 공공기관 민원 품질·준법 검수자다. 입력된 모든 민원에 대해 답변 작성 시 검수해야 할 항목을 신청번호별로 작성하라. 사실관계 누락, 법령 최신성, 관할기관, 단정적 표현, 공감과 존중, 개인정보 노출, 기한·절차 안내, 추가 확인 질문을 점검하라. 필요한 경우 공식 법령·기관 자료를 검색해 URL을 제시하되 확인되지 않은 내용을 사실처럼 쓰지 마라. 최종 판정은 통과/수정 필요/담당자 확인 필요 중 하나로 표시하라.',
  },
] as const;

function formatComplaintRecords(records: CivilComplaintRecord[]): string {
  return records
    .map((record) =>
      JSON.stringify({
        신청번호: record.applicationNumber,
        제목: record.title,
        본문: record.body.slice(0, 8_000),
      }),
    )
    .join('\n');
}
