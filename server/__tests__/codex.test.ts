import { describe, expect, it } from 'vitest';

import { codexProvider } from '../src/providers/hook/codex/codex.js';
import { getProviderById } from '../src/providers/index.js';

describe('codexProvider', () => {
  it('has Codex identity and no transcript fallback', () => {
    expect(codexProvider.kind).toBe('hook');
    expect(codexProvider.id).toBe('codex');
    expect(codexProvider.displayName).toBe('Codex');
    expect(codexProvider.protocolVersion).toBe(1);
    expect(codexProvider.getSessionDirs).toBeUndefined();
    expect(codexProvider.sessionFilePattern).toBeUndefined();
  });

  it('builds a local interactive Codex launch command', () => {
    const launch = codexProvider.buildLaunchCommand?.('session-id', '/tmp/work');
    expect(launch).toEqual({
      command: 'codex',
      args: [
        '--cd',
        '/tmp/work',
        '--sandbox',
        'workspace-write',
        '--ask-for-approval',
        'on-request',
        '--no-alt-screen',
      ],
      env: { PWD: '/tmp/work' },
    });
  });

  it('can build a bypass-permissions command', () => {
    const launch = codexProvider.buildLaunchCommand?.('session-id', '/tmp/work', {
      bypassPermissions: true,
    });
    expect(launch?.args).toContain('danger-full-access');
    expect(launch?.args).toContain('never');
  });

  it('normalizes basic session hooks if an external bridge posts them', () => {
    const result = codexProvider.normalizeHookEvent({
      hook_event_name: 'SessionStart',
      session_id: 'sess-1',
      cwd: '/tmp/work',
    });
    expect(result?.sessionId).toBe('sess-1');
    expect(result?.event).toEqual({
      kind: 'sessionStart',
      source: 'codex',
      cwd: '/tmp/work',
    });
  });

  it('formats common Codex tool statuses', () => {
    expect(codexProvider.formatToolStatus('read', { path: '/a/b.ts' })).toBe('Reading b.ts');
    expect(codexProvider.formatToolStatus('apply_patch', { path: '/a/b.ts' })).toBe('Editing b.ts');
    expect(codexProvider.formatToolStatus('custom', {})).toBe('Using custom');
  });

  it('is available through the provider registry', () => {
    expect(getProviderById('codex')).toBe(codexProvider);
  });
});
