import { Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { Link } from 'react-router';
import { PageHeading } from '../page.tsx';
import { BoardStyles, Logo, SharedBoard } from './pictures.tsx';
import styles from './start.module.css';

const REPOSITORY = 'https://github.com/gabiliz/canvasly';

/** The home page of someone who is not signed in. */
export function StartPage() {
  return (
    <div className={styles.page}>
      <div className={styles.mat} aria-hidden="true" />
      <header className={styles.green}>
        <nav className={`${styles.column} ${styles.nav}`} aria-label="Main">
          <span className={styles.brand}>
            <Logo />
            Canvasly
          </span>
          <a className={styles.navLink} href={REPOSITORY}>
            GitHub
          </a>
          <Link className={styles.navLink} to="/login">
            Sign in
          </Link>
        </nav>
      </header>
      <main>
        <div className={`${styles.green} ${styles.hero}`}>
          <div className={styles.column}>
            <PageHeading title="Canvasly" className={styles.title}>
              Draw it out, together.
            </PageHeading>
            <p className={styles.lead}>
              A whiteboard for diagrams, notes and half-finished ideas. Share a board and see
              everyone draw as it happens.
            </p>
            <div className={styles.actions}>
              <Button asChild size="lg" className={styles.primary}>
                <Link to="/demo">Try it without an account</Link>
              </Button>
              <Button asChild size="lg" variant="outline" className={styles.secondary}>
                <Link to="/register">Create an account</Link>
              </Button>
            </div>
            <SharedBoard />
          </div>
        </div>
        <div className={`${styles.column} ${styles.body}`}>
          <section className={styles.feature}>
            <div>
              <h2>Make the board yours</h2>
              <Text as="p" tone="muted">
                Pen on paper, a cutting mat, a blueprint. Pick a style in one click, and everyone on
                the board sees it.
              </Text>
            </div>
            <BoardStyles />
          </section>
          <section className={`${styles.feature} ${styles.codeFeature}`}>
            <div>
              <h2>Code belongs here too</h2>
              <Text as="p" tone="muted">
                Put a snippet in a code block and it keeps its colors, right beside the diagram that
                explains it.
              </Text>
            </div>
            <CodeSample />
          </section>
          <div className={styles.feature}>
            <section>
              <h2>Keep drawing when the Wi-Fi drops</h2>
              <Text as="p" tone="muted">
                Your changes stay on your device and merge with everyone else's when you are back.
              </Text>
            </section>
            <section>
              <h2>Big boards stay smooth</h2>
              <Text as="p" tone="muted">
                120 frames per second with 5,000 elements in view, measured on an Apple M2 Pro.{' '}
                <a className={styles.textLink} href={`${REPOSITORY}/blob/main/docs/benchmarks.md`}>
                  See the benchmarks
                </a>
              </Text>
            </section>
          </div>
          <section className={styles.end}>
            <h2>Start with an empty board.</h2>
            <Button asChild size="lg">
              <Link to="/demo">Open the demo</Link>
            </Button>
          </section>
        </div>
      </main>
      <footer className={`${styles.column} ${styles.footer}`}>
        <span>Made by Gabriela Liz</span>
        <a href={REPOSITORY}>Source on GitHub</a>
      </footer>
    </div>
  );
}

function CodeSample() {
  const k = styles.keyword;
  const n = styles.name;
  return (
    <pre className={styles.code}>
      <code>
        <span className={k}>function</span> <span className={n}>total</span>(items) {'{\n  '}
        <span className={k}>let</span> sum = <span className={k}>0</span>;{'\n  '}
        <span className={k}>for</span> (<span className={k}>const</span> item{' '}
        <span className={k}>of</span> items) {'{\n    '}sum += item.price;{'\n  }\n  '}
        <span className={k}>return</span> sum;{'\n}'}
      </code>
    </pre>
  );
}
