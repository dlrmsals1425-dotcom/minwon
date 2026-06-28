import { describe, expect, it } from 'vitest';

import { openRouterProvider } from '../src/providers/hook/openrouter/openrouter.js';
import { getProviderById, getProviderIds } from '../src/providers/index.js';

describe('openRouterProvider', () => {
  it('is the default registered provider', () => {
    expect(getProviderById(undefined)).toBe(openRouterProvider);
    expect(getProviderById('openrouter')).toBe(openRouterProvider);
    expect(getProviderIds()).toContain('openrouter');
  });

  it('uses server-owned request activity instead of hooks or a CLI command', async () => {
    expect(openRouterProvider.buildLaunchCommand).toBeUndefined();
    expect(openRouterProvider.normalizeHookEvent({})).toBeNull();
    expect(await openRouterProvider.areHooksInstalled()).toBe(false);
    expect(openRouterProvider.readingTools).toEqual(
      new Set(['read_file', 'list_files', 'search_files']),
    );
  });
});
