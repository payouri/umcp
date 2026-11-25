import { fsModule } from './fs/module.ts';
import type { ModuleDefinition } from './module.ts';

/** Every known Module, by name. The Gateway reads it to detect `config_missing`. */
export const registry: Readonly<Record<string, ModuleDefinition>> = {
  fs: fsModule,
};

export function findModule(name: string): ModuleDefinition | undefined {
  return Object.hasOwn(registry, name) ? registry[name] : undefined;
}
