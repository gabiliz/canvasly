import { Button } from '@gabiliz/forge-react/button';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { PageHeading } from './page.tsx';
import styles from './pages.module.css';

interface BoardBarProps {
  readonly title: string;
  readonly back: string;
  readonly children?: ReactNode;
}

/** On top of the board, in the corner that its own controls leave free. */
export function BoardBar({ title, back, children }: BoardBarProps) {
  return (
    <header className={styles.bar}>
      <Button asChild variant="ghost" size="sm">
        <Link
          to="/"
          aria-label={back}
          // With something selected, the board uses Enter to edit it and the link would do nothing.
          onKeyDown={(event) => event.key === 'Enter' && event.stopPropagation()}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
            <path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </Link>
      </Button>
      <PageHeading className={styles.barTitle}>{title}</PageHeading>
      {children}
    </header>
  );
}
