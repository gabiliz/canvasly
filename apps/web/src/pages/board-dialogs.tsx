import { type BoardInput, boardInputSchema } from '@canvasly/shared';
import { Stack } from '@gabiliz/forge-react';
import { Button, type ButtonProps } from '@gabiliz/forge-react/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@gabiliz/forge-react/dialog';
import { TextField } from '@gabiliz/forge-react/text-field';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { deleteBoard } from '../api/endpoints.ts';
import { boardsQuery, meQuery } from '../api/queries.ts';
import { deleteCopy } from '../collab/copies.ts';
import { ErrorMessage, SubmitButton, useForm } from './form.tsx';
import styles from './pages.module.css';

interface TitleFormProps {
  /** The current title, when there is one. */
  readonly title?: string;
  readonly action: string;
  readonly save: (input: BoardInput) => Promise<void>;
}

interface TitleDialogProps extends TitleFormProps {
  readonly trigger: string;
  readonly variant?: ButtonProps['variant'];
  readonly heading: string;
}

export function TitleDialog({ trigger, variant = 'solid', heading, ...form }: TitleDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        variant={variant}
        size={variant === 'ghost' ? 'sm' : 'md'}
        // Otherwise a list of boards has many buttons with the same name.
        aria-label={form.title && `${trigger} ${form.title}`}
      >
        {trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{heading}</DialogTitle>
        <TitleForm {...form} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function TitleForm({ title, action, save, onSaved }: TitleFormProps & { onSaved: () => void }) {
  const { form, errorOf, formError, pending } = useForm({
    schema: boardInputSchema,
    messages: { title: 'Enter a title, with up to 120 characters.' },
    submit: async (input) => {
      await save(input);
      onSaved();
    },
  });
  return (
    <Stack as="form" {...form}>
      <TextField
        label="Title"
        name="title"
        defaultValue={title}
        autoComplete="off"
        required
        error={errorOf('title')}
      />
      <ErrorMessage error={formError} />
      <Stack direction="row" justify="end" gap={2}>
        <DialogClose>Cancel</DialogClose>
        <SubmitButton pending={pending}>{action}</SubmitButton>
      </Stack>
    </Stack>
  );
}

export function DeleteBoardDialog({ id, title }: { id: string; title: string }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => deleteBoard(id),
    onSuccess: () => {
      const user = client.getQueryData(meQuery.queryKey);
      if (user) void deleteCopy({ userId: user.id, boardId: id });
      client.setQueryData(boardsQuery.queryKey, (boards) =>
        boards?.filter((board) => board.id !== id),
      );
    },
    // Also after an error, which can mean that the board is gone or the role changed.
    onSettled: () => void client.invalidateQueries(boardsQuery),
  });
  return (
    <Dialog onOpenChange={() => remove.reset()}>
      <DialogTrigger variant="ghost" size="sm" aria-label={`Delete ${title}`}>
        Delete
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Delete this board?</DialogTitle>
        <DialogDescription className={styles.anyLength}>
          “{title}” and everything on it will be gone for everyone. This cannot be undone.
        </DialogDescription>
        <ErrorMessage error={remove.error} />
        <Stack direction="row" justify="end" gap={2}>
          <DialogClose>Cancel</DialogClose>
          <Button
            aria-disabled={remove.isPending}
            onClick={() => !remove.isPending && remove.mutate()}
          >
            Delete board
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

interface SignOutDialogProps {
  /** Titles of the boards with edits that were not sent. It is open while there are some. */
  readonly boards: readonly string[];
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function SignOutDialog({ boards, onCancel, onConfirm }: SignOutDialogProps) {
  const titles = new Intl.ListFormat('en').format(boards.map((title) => `“${title}”`));
  return (
    <Dialog open={boards.length > 0} onOpenChange={onCancel}>
      <DialogContent>
        <DialogTitle>Sign out and lose changes?</DialogTitle>
        <DialogDescription className={styles.anyLength}>
          Your last changes to {titles} may not have been sent. They are saved on this device, and
          signing out deletes them. To send them, open the board while you are online.
        </DialogDescription>
        <Stack direction="row" justify="end" gap={2}>
          <DialogClose>Stay signed in</DialogClose>
          <Button onClick={onConfirm}>Sign out anyway</Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
