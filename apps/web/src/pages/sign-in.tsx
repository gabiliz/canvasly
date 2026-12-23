import { loginSchema, registerSchema, type User } from '@canvasly/shared';
import { Stack, Text } from '@gabiliz/forge-react';
import { TextField } from '@gabiliz/forge-react/text-field';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { login, register } from '../api/endpoints.ts';
import { changeUser } from '../api/queries.ts';
import { ErrorMessage, SubmitButton, useForm } from './form.tsx';
import { PageHeading } from './page.tsx';
import styles from './pages.module.css';

const INVALID_EMAIL = 'Enter an email address, such as ana@example.com.';

/** Once there is a user, `SignedOut` leaves these pages. */
function useSignIn<Input>(send: (input: Input) => Promise<User>) {
  const client = useQueryClient();
  return async (input: Input) => changeUser(client, await send(input));
}

export function LoginPage() {
  const { search } = useLocation();
  const { form, errorOf, formError, pending } = useForm({
    schema: loginSchema,
    messages: { email: INVALID_EMAIL, password: 'Enter your password.' },
    submit: useSignIn(login),
  });
  return (
    <AuthPage
      heading="Sign in"
      footer={
        <>
          New here? <Link to={{ pathname: '/register', search }}>Create an account</Link>
        </>
      }
    >
      <Stack as="form" {...form}>
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          required
          error={errorOf('email')}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          error={errorOf('password')}
        />
        <ErrorMessage error={formError} />
        <SubmitButton pending={pending}>{pending ? 'Signing in…' : 'Sign in'}</SubmitButton>
      </Stack>
    </AuthPage>
  );
}

export function RegisterPage() {
  const { search } = useLocation();
  const { form, errorOf, formError, pending } = useForm({
    schema: registerSchema,
    messages: {
      name: 'Enter your name, with up to 60 characters.',
      email: INVALID_EMAIL,
      password: 'Enter a password with 10 to 128 characters.',
    },
    fieldErrors: { email_taken: 'email' },
    submit: useSignIn(register),
  });
  return (
    <AuthPage
      heading="Create an account"
      footer={
        <>
          Already have an account? <Link to={{ pathname: '/login', search }}>Sign in</Link>
        </>
      }
    >
      <Stack as="form" {...form}>
        <TextField
          label="Name"
          name="name"
          description="Other people on your boards see it."
          autoComplete="name"
          required
          error={errorOf('name')}
        />
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          error={errorOf('email')}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          description="At least 10 characters."
          autoComplete="new-password"
          required
          error={errorOf('password')}
        />
        <ErrorMessage error={formError} />
        <SubmitButton pending={pending}>
          {pending ? 'Creating the account…' : 'Create account'}
        </SubmitButton>
      </Stack>
    </AuthPage>
  );
}

function AuthPage({
  heading,
  footer,
  children,
}: {
  heading: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className={styles.auth}>
      <Link to="/" className={styles.brand}>
        Canvasly
      </Link>
      <div className={styles.card}>
        <PageHeading>{heading}</PageHeading>
        {children}
        <Text as="p" size="sm" tone="muted">
          {footer}
        </Text>
      </div>
    </main>
  );
}
