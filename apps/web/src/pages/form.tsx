import type { ErrorCode } from '@canvasly/shared';
import { Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { ApiError } from '../api/client.ts';

type Field<S extends z.ZodObject> = keyof z.output<S> & string;

interface FormOptions<S extends z.ZodObject> {
  readonly schema: S;
  /** What to say about each field when the schema refuses it. */
  readonly messages: Record<Field<S>, string>;
  /** The errors of the API that are about one field. The others are about the whole form. */
  readonly fieldErrors?: Partial<Record<ErrorCode, Field<S>>>;
  readonly submit: (input: z.output<S>) => Promise<void>;
}

/** Reads the fields by name when the form is sent, so they need no state of their own. */
export function useForm<S extends z.ZodObject>({
  schema,
  messages,
  fieldErrors = {},
  submit,
}: FormOptions<S>) {
  const ref = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Partial<Record<Field<S>, string>>>({});
  const mutation = useMutation({ mutationFn: submit });
  // `isPending` only changes on the next render, which is too late for a fast double click.
  const busy = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when there are new errors to show.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const fieldOf = (error: Error | null): Field<S> | undefined =>
    error instanceof ApiError ? (fieldErrors as Record<string, Field<S>>)[error.code] : undefined;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    mutation.reset();
    const input = schema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!input.success) {
      const refused = input.error.issues.map((issue) => issue.path[0] as Field<S>);
      setErrors(
        Object.fromEntries(refused.map((field) => [field, messages[field]])) as typeof errors,
      );
      return;
    }
    setErrors({});
    busy.current = true;
    mutation.mutate(input.data, {
      onError: (error) => {
        const field = fieldOf(error);
        if (field) setErrors({ [field]: error.message } as typeof errors);
      },
      onSettled: () => {
        busy.current = false;
      },
    });
  };

  return {
    /** Our own messages, because the browser's cannot be styled or read again. */
    form: { ref, onSubmit, noValidate: true },
    /** An alert, because the focus may already be on the field, and then nothing would be read. */
    errorOf: (field: Field<S>): ReactNode =>
      errors[field] && <span role="alert">{errors[field]}</span>,
    formError: fieldOf(mutation.error) ? null : mutation.error,
    pending: mutation.isPending,
  };
}

export function ErrorMessage({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <Text as="p" size="sm" tone="danger" role="alert">
      {error instanceof ApiError ? error.message : 'Something went wrong. Try again soon.'}
    </Text>
  );
}

/** Stays focusable while the form is being sent, so the keyboard focus is not lost. */
export function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <Button type="submit" aria-disabled={pending}>
      {children}
    </Button>
  );
}
