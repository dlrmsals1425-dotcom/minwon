import { spawn } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import type { HookProvider } from '../../core/src/provider.js';
import type { AgentRuntime } from './agentRuntime.js';
import type { AgentStateStore } from './agentStateStore.js';
import { LAYOUT_FILE_DIR } from './constants.js';
import type { AgentState } from './types.js';

const launchedProcesses = new Map<number, { pid?: number; dispose?: () => void }>();

export interface StandaloneLaunchOptions {
  store: AgentStateStore;
  runtime?: AgentRuntime;
  provider: HookProvider;
  cwd: string;
  bypassPermissions?: boolean;
}

export function launchStandaloneAgent(options: StandaloneLaunchOptions): AgentState {
  const { store, runtime, provider, cwd, bypassPermissions } = options;
  const sessionId = crypto.randomUUID();
  const launch = provider.buildLaunchCommand?.(sessionId, cwd, { bypassPermissions });
  if (!launch) {
    throw new Error(`${provider.displayName} buildLaunchCommand is not implemented`);
  }

  const id = store.nextAgentId.current++;
  const agent: AgentState = {
    id,
    sessionId,
    isExternal: false,
    providerId: provider.id,
    projectDir: cwd,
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
  };

  store.set(id, agent);
  runtime?.registerAgent(sessionId, id);
  store.persist();

  const launched = openInteractiveCli(launch.command, launch.args, cwd);
  launchedProcesses.set(id, launched);

  const toolId = `standalone-launch-${sessionId}`;
  store.broadcast({
    type: 'agentToolStart',
    id,
    toolId,
    status: `Running ${provider.displayName}`,
    toolName: 'shell',
  });
  setTimeout(() => {
    store.broadcast({ type: 'agentToolDone', id, toolId });
    store.broadcast({ type: 'agentStatus', id, status: 'waiting', awaitingInput: true });
  }, 1500);

  return agent;
}

export function closeStandaloneAgent(
  id: number,
  store: AgentStateStore,
  runtime?: AgentRuntime,
): void {
  const launched = launchedProcesses.get(id);
  launched?.dispose?.();
  launchedProcesses.delete(id);
  if (runtime) runtime.removeAgent(id);
  else store.delete(id);
  store.persist();
}

function openInteractiveCli(
  command: string,
  args: string[],
  cwd: string,
): { pid?: number; dispose?: () => void } {
  if (process.platform === 'darwin') {
    return openInMacTerminal(command, args, cwd);
  }

  const child = spawn(command, args, {
    cwd,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return {
    pid: child.pid,
    dispose: () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          /* process may already be gone */
        }
      }
    },
  };
}

function openInMacTerminal(
  command: string,
  args: string[],
  cwd: string,
): { pid?: number; dispose?: () => void } {
  const dir = path.join(os.homedir(), LAYOUT_FILE_DIR, 'launchers');
  fs.mkdirSync(dir, { recursive: true });

  const scriptPath = path.join(dir, `codex-${Date.now()}-${crypto.randomUUID()}.command`);
  const commandLine = [command, ...args].map(shellQuote).join(' ');
  const script = [
    '#!/bin/zsh',
    `cd ${shellQuote(cwd)}`,
    'echo "[Pixel Agents] Starting agent..."',
    `exec ${commandLine}`,
    '',
  ].join('\n');

  fs.writeFileSync(scriptPath, script, { mode: 0o700 });
  const child = spawn('open', [scriptPath], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  return { pid: child.pid };
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_/:=.,@%+-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}
