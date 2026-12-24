import { Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { Link, Outlet, ScrollRestoration, useNavigation } from 'react-router';
import { Loading, MessagePage } from './page.tsx';
import styles from './pages.module.css';

/** Around every page. */
export function Root() {
  const { state } = useNavigation();
  return (
    <>
      <Outlet />
      {/* The board is a separate download, and the page before it stays until it arrives. */}
      {state === 'loading' && (
        <div className={styles.navigating}>
          <Loading />
        </div>
      )}
      <ScrollRestoration />
    </>
  );
}

export function UnknownPage() {
  return (
    <MessagePage heading="Page not found">
      <Text as="p" tone="muted">
        There is nothing at this address.
      </Text>
      <Button asChild>
        <Link to="/">Go to the start page</Link>
      </Button>
    </MessagePage>
  );
}

/** A bug, or a part of the app that could not be downloaded. */
export function CrashPage() {
  return (
    <MessagePage heading="Something went wrong">
      <Text as="p" tone="muted">
        This page could not be shown. Loading it again may help.
      </Text>
      <Button onClick={() => window.location.reload()}>Load again</Button>
    </MessagePage>
  );
}
