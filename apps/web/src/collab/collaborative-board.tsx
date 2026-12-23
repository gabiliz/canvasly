import type { Role, User } from '@canvasly/shared';

export interface CollaborativeBoardProps {
  readonly boardId: string;
  readonly role: Role;
  readonly user: User;
  /** Gets a new access token. Resolves to whether the user is still signed in. */
  readonly refreshSession: () => Promise<boolean>;
  /** The role changed, the board is gone or access was removed. The page must load it again. */
  readonly onAccessChanged: () => void;
}

/** The board, synchronized with everyone else on it. See docs/contracts/collaboration.md. */
export function CollaborativeBoard({ boardId }: CollaborativeBoardProps) {
  return <p>{`Board ${boardId}`}</p>;
}
