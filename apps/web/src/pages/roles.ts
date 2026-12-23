import type { Role, ShareInput } from '@canvasly/shared';

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
};

/** The roles that can be given to someone. */
export const SHARED_ROLES: { value: ShareInput['role']; label: string }[] = [
  { value: 'editor', label: ROLE_LABELS.editor },
  { value: 'viewer', label: ROLE_LABELS.viewer },
];
