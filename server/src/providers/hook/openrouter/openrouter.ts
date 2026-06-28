import type { AgentEvent, HookProvider } from '../../../../../core/src/provider.js';

function normalizeHookEvent(_raw: Record<string, unknown>): {
  sessionId: string;
  event: AgentEvent;
} | null {
  return null;
}

async function noop(): Promise<void> {
  // OpenRouter workers are driven directly by the server, so hooks are unnecessary.
}

export const openRouterProvider: HookProvider = {
  kind: 'hook',
  id: 'openrouter',
  displayName: 'OpenRouter',
  protocolVersion: 1,
  normalizeHookEvent,
  installHooks: noop,
  uninstallHooks: noop,
  areHooksInstalled: async () => false,
  formatToolStatus: (toolName) => `Using ${toolName}`,
  permissionExemptTools: new Set(),
  subagentToolNames: new Set(),
  readingTools: new Set(['read_file', 'list_files', 'search_files']),
};
