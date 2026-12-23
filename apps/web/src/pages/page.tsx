import { Stack, Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { createContext, type ReactNode, type Ref, useContext, useEffect, useRef } from 'react';
import { ErrorMessage } from './form.tsx';
import styles from './pages.module.css';

/** The heading of the last page, or `null` while the first one has not been shown. */
export const LastHeading = createContext<{ current: HTMLElement | null }>({ current: null });

interface PageHeadingProps {
  readonly children: string;
  /** Name of the browser tab, when it is not the heading. */
  readonly title?: string;
  readonly className?: string | undefined;
  readonly ref?: Ref<HTMLHeadingElement>;
}

/**
 * The `h1` of a page. It names the browser tab and takes the focus after a navigation, because the
 * link that was used is gone. On the first page the browser already does the right thing.
 */
export function PageHeading({ children, title = children, className, ref }: PageHeadingProps) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  const last = useContext(LastHeading);

  useEffect(() => {
    document.title = title === 'Canvasly' ? title : `${title} – Canvasly`;
  }, [title]);

  useEffect(() => {
    // Strict mode runs this twice with the same element, which is not a navigation.
    if (last.current && last.current !== heading.current)
      heading.current?.focus({ preventScroll: true });
    last.current = heading.current;
  }, [last]);

  return (
    <h1
      ref={(element) => {
        heading.current = element;
        if (typeof ref === 'function') ref(element);
        else if (ref) ref.current = element;
      }}
      tabIndex={-1}
      className={className ?? styles.heading}
    >
      {children}
    </h1>
  );
}

/** Text in the middle of the screen: messages, errors and the introduction. */
export function MessagePage({
  heading,
  title = heading,
  children,
}: {
  heading: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <main className={styles.message}>
      <Stack gap={4} align="start">
        <PageHeading title={title}>{heading}</PageHeading>
        {children}
      </Stack>
    </main>
  );
}

export function LoadFailedPage({
  heading,
  error,
  onRetry,
}: {
  heading: string;
  error: Error;
  onRetry: () => void;
}) {
  return (
    <MessagePage heading={heading}>
      <ErrorMessage error={error} />
      <Button onClick={onRetry}>Try again</Button>
    </MessagePage>
  );
}

export function Loading({ children = 'Loading…' }: { children?: string }) {
  return (
    <Text as="p" tone="muted" role="status" className={styles.loading}>
      {children}
    </Text>
  );
}

/** When something is removed from a list along with the focus, moves the focus to `target`. */
export function useFocusAfterRemoval(count: number, target: { current: HTMLElement | null }) {
  const previous = useRef(count);
  useEffect(() => {
    if (count < previous.current && document.activeElement === document.body)
      target.current?.focus();
    previous.current = count;
  }, [count, target]);
}
