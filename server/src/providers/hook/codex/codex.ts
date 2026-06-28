import * as path from 'path';

import type { AgentEvent, HookProvider } from '../../../../../core/src/provider.js';
import {
  BASH_COMMAND_DISPLAY_MAX_LENGTH,
  TASK_DESCRIPTION_DISPLAY_MAX_LENGTH,
} from '../../../constants.js';
import { CODEX_TERMINAL_NAME_PREFIX } from './constants.js';

function normalizeHookEvent(raw: Record<string, unknown>): {
  sessionId: string;
  event: AgentEvent;
} | null {
  const sessionId = raw.session_id;
  const eventName = raw.hook_event_name;
  if (typeof sessionId !== 'string' || typeof eventName !== 'string') return null;

  switch (eventName) {
    case 'SessionStart':
      return {
        sessionId,
        event: {
          kind: 'sessionStart',
          source: typeof raw.source === 'string' ? raw.source : 'codex',
          cwd: typeof raw.cwd === 'string' ? raw.cwd : undefined,
        },
      };
    case 'SessionEnd':
      return {
        sessionId,
        event: {
          kind: 'sessionEnd',
          reason: typeof raw.reason === 'string' ? raw.reason : undefined,
        },
      };
    default:
      return null;
  }
}

function base(p: unknown): string {
  return typeof p === 'string' ? path.basename(p) : '';
}

export function formatCodexToolStatus(toolName: string, input?: unknown): string {
  const inp = (input ?? {}) as Record<string, unknown>;
  switch (toolName) {
    case 'read':
    case 'open':
      return `Reading ${base(inp.path ?? inp.file_path)}`;
    case 'edit':
    case 'apply_patch':
      return `Editing ${base(inp.path ?? inp.file_path)}`;
    case 'write':
      return `Writing ${base(inp.path ?? inp.file_path)}`;
    case 'exec':
    case 'shell':
    case 'bash': {
      const cmd = typeof inp.command === 'string' ? inp.command : '';
      return `Running: ${cmd.length > BASH_COMMAND_DISPLAY_MAX_LENGTH ? cmd.slice(0, BASH_COMMAND_DISPLAY_MAX_LENGTH) + '\u2026' : cmd}`;
    }
    case 'search':
    case 'rg':
      return 'Searching code';
    case 'web_search':
      return 'Searching the web';
    case 'task': {
      const desc = typeof inp.description === 'string' ? inp.description : '';
      return desc
        ? `Subtask: ${desc.length > TASK_DESCRIPTION_DISPLAY_MAX_LENGTH ? desc.slice(0, TASK_DESCRIPTION_DISPLAY_MAX_LENGTH) + '\u2026' : desc}`
        : 'Running subtask';
    }
    default:
      return `Using ${toolName}`;
  }
}

function buildLaunchCommand(
  _sessionId: string,
  cwd: string,
  opts?: { bypassPermissions?: boolean },
): { command: string; args: string[]; env?: Record<string, string> } {
  const args = ['--cd', cwd, '--sandbox', 'workspace-write', '--ask-for-approval', 'on-request'];

  if (opts?.bypassPermissions) {
    args.splice(args.indexOf('--sandbox') + 1, 1, 'danger-full-access');
    args.splice(args.indexOf('--ask-for-approval') + 1, 1, 'never');
  }

  args.push('--no-alt-screen');
  return { command: 'codex', args, env: { PWD: cwd } };
}

async function noop(): Promise<void> {
  // Codex does not currently use Pixel Agents hook installation.
}

export const codexProvider: HookProvider = {
  kind: 'hook',
  id: 'codex',
  displayName: 'Codex',
  protocolVersion: 1,

  normalizeHookEvent,

  installHooks: noop,
  uninstallHooks: noop,
  areHooksInstalled: async () => false,

  formatToolStatus: formatCodexToolStatus,
  permissionExemptTools: new Set(['task']),
  subagentToolNames: new Set(['task']),
  readingTools: new Set(['read', 'open', 'search', 'rg', 'web_search']),
  terminalNamePrefix: CODEX_TERMINAL_NAME_PREFIX,

  buildLaunchCommand,
};
