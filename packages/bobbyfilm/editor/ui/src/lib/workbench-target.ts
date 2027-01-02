import type { Plugin } from './plugins.ts';

/** Resolve only a unique, enabled command handler. Never enqueue work for an absent plugin. */
export function targetFor(plugins: readonly Pick<Plugin, 'on' | 'workbench' | 'handles'>[],
  command: 'take-workflow' | 'open-cut-tool'): string | undefined {
  const targets = plugins.filter(p => p.on && p.workbench && Array.isArray(p.handles) && p.handles.includes(command));
  return targets.length === 1 ? targets[0].workbench : undefined;
}
