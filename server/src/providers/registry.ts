import type { HookProvider } from '../../../core/src/provider.js';
import { claudeProvider } from './hook/claude/claude.js';
import { codexProvider } from './hook/codex/codex.js';
import { openRouterProvider } from './hook/openrouter/openrouter.js';

export const bundledProviders = [claudeProvider, codexProvider, openRouterProvider] as const;

export type BundledProviderId = (typeof bundledProviders)[number]['id'];

export function getProviderById(id: string | undefined): HookProvider {
  const normalized = (id ?? 'openrouter').toLowerCase();
  return bundledProviders.find((provider) => provider.id === normalized) ?? claudeProvider;
}

export function getProviderIds(): string[] {
  return bundledProviders.map((provider) => provider.id);
}
