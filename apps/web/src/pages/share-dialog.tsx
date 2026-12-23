import { type Member, type ShareInput, shareSchema } from '@canvasly/shared';
import { Stack, Text, VisuallyHidden } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@gabiliz/forge-react/dialog';
import { Select } from '@gabiliz/forge-react/select';
import { TextField } from '@gabiliz/forge-react/text-field';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SyntheticEvent, useRef, useState } from 'react';
import { removeMember, shareBoard } from '../api/endpoints.ts';
import { membersQuery } from '../api/queries.ts';
import { ErrorMessage, SubmitButton, useForm } from './form.tsx';
import { Loading, useFocusAfterRemoval } from './page.tsx';
import styles from './pages.module.css';
import { ROLE_LABELS, SHARED_ROLES } from './roles.ts';

/** The board behind listens to the whole window, and would take letters and Delete for itself. */
const keepFromBoard = (event: SyntheticEvent) => event.stopPropagation();

export function ShareDialog({ boardId }: { boardId: string }) {
  return (
    <Dialog>
      <DialogTrigger size="sm">Share</DialogTrigger>
      <DialogContent
        onKeyDown={keepFromBoard}
        onCopy={keepFromBoard}
        onCut={keepFromBoard}
        onPaste={keepFromBoard}
      >
        <Sharing boardId={boardId} />
      </DialogContent>
    </Dialog>
  );
}

function Sharing({ boardId }: { boardId: string }) {
  const client = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  /** What just changed, for people who cannot see the list. */
  const [news, setNews] = useState('');
  const { data: members, error, refetch } = useQuery(membersQuery(boardId));
  useFocusAfterRemoval(members?.length ?? 0, heading);

  const reload = () => client.invalidateQueries(membersQuery(boardId));
  const share = async (input: ShareInput) => {
    setNews('');
    const { user, role } = await shareBoard(boardId, input);
    await reload();
    setNews(`${user.name} is now ${role === 'editor' ? 'an editor' : 'a viewer'}.`);
  };
  const remove = async ({ user }: Member) => {
    setNews('');
    await removeMember(boardId, user.id);
    await reload();
    setNews(`${user.name} was removed.`);
  };

  return (
    <>
      <DialogTitle>Share this board</DialogTitle>
      <AddMember share={share} />
      <h3 ref={heading} tabIndex={-1} className={styles.subheading}>
        People with access
      </h3>
      {members ? (
        <ul className={styles.list}>
          {members.map((member) => (
            <MemberItem key={member.user.id} member={member} share={share} remove={remove} />
          ))}
        </ul>
      ) : error ? (
        <Stack gap={3} align="start">
          <ErrorMessage error={error} />
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              // This button is about to disappear.
              heading.current?.focus();
              void refetch();
            }}
          >
            Try again
          </Button>
        </Stack>
      ) : (
        <Loading />
      )}
      <Text as="p" size="sm" tone="muted" role="status" className={styles.anyLength}>
        {news}
      </Text>
      <Stack direction="row" justify="end">
        <DialogClose>Done</DialogClose>
      </Stack>
    </>
  );
}

type Share = (input: ShareInput) => Promise<void>;

function AddMember({ share }: { share: Share }) {
  const email = useRef<HTMLInputElement>(null);
  const { form, errorOf, formError, pending } = useForm({
    schema: shareSchema,
    messages: { email: 'Enter the email address of their account.', role: 'Choose a role.' },
    fieldErrors: { user_not_found: 'email' },
    submit: async (input) => {
      await share(input);
      if (!email.current) return;
      email.current.value = '';
      email.current.focus();
    },
  });
  return (
    <Stack as="form" gap={3} {...form}>
      <TextField
        ref={email}
        label="Email"
        name="email"
        type="email"
        autoComplete="off"
        required
        error={errorOf('email')}
      />
      <Stack direction="row" gap={3} align="end">
        <div className={styles.grow}>
          <Select
            label="Role"
            name="role"
            items={SHARED_ROLES}
            defaultValue="editor"
            error={errorOf('role')}
          />
        </div>
        <SubmitButton pending={pending}>Add</SubmitButton>
      </Stack>
      <ErrorMessage error={formError} />
    </Stack>
  );
}

function MemberItem({
  member,
  share,
  remove,
}: {
  member: Member;
  share: Share;
  remove: (member: Member) => Promise<void>;
}) {
  const { user, role } = member;
  const change = useMutation({
    mutationFn: (next: ShareInput['role'] | 'none') =>
      next === 'none' ? remove(member) : share({ email: user.email, role: next }),
  });
  const chosen = change.isPending && change.variables !== 'none' ? change.variables : role;
  return (
    <li className={styles.item}>
      <div className={styles.itemText}>
        <Text as="p" weight="medium">
          {user.name}
        </Text>
        <Text as="p" size="sm" tone="muted">
          {user.email}
        </Text>
      </div>
      {role === 'owner' ? (
        <Text size="sm" tone="muted">
          {ROLE_LABELS.owner}
        </Text>
      ) : (
        <Stack direction="row" gap={2} align="center">
          <div className={styles.memberRole}>
            <Select
              label={<VisuallyHidden>{`Role of ${user.name}`}</VisuallyHidden>}
              items={SHARED_ROLES}
              value={chosen}
              onValueChange={(next) => {
                if (!change.isPending && next !== role) change.mutate(next as ShareInput['role']);
              }}
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Remove ${user.name}`}
            aria-disabled={change.isPending}
            onClick={() => !change.isPending && change.mutate('none')}
          >
            Remove
          </Button>
        </Stack>
      )}
      {change.error && (
        <div className={styles.itemError}>
          <ErrorMessage error={change.error} />
        </div>
      )}
    </li>
  );
}
