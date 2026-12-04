import type { Definition } from './types.ts';
export function isPackEditor(d: Definition) {
  return (
    d.workspaceKind === 'pack-editor' ||
    (d.workspaceKind === undefined && !!d.packSource && /(?:—|-) pack editor$/.test(d.name))
  );
}
