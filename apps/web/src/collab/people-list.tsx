import { Button } from '@gabiliz/forge-react/button';
import { Popover, PopoverContent, PopoverTrigger } from '@gabiliz/forge-react/popover';
import { useState } from 'react';
import { useStore } from 'zustand';
import styles from './collaboration.module.css';
import type { Following } from './following.ts';
import type { Person, Presence } from './presence.ts';

const MAX_AVATARS = 3;

/** Who is here. Choosing someone follows them, and choosing them again stops. */
export function PeopleList({ presence, following }: { presence: Presence; following: Following }) {
  const [open, setOpen] = useState(false);
  const people = useStore(presence.people);
  const followed = useStore(following.person);
  const count = people.length === 1 ? '1 person here' : `${people.length} people here`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger variant="ghost" size="sm">
        <span className={styles.avatars} aria-hidden="true">
          {people.slice(0, MAX_AVATARS).map((person) => (
            <Avatar key={person.id} person={person} />
          ))}
        </span>
        {count}
      </PopoverTrigger>
      <PopoverContent aria-label="People on this board">
        <ul className={styles.people}>
          {people.map((person) => (
            <li key={person.id}>
              {person.isSelf ? (
                <span className={styles.person}>
                  <Avatar person={person} />
                  {`${person.name} (you)`}
                </span>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.person}
                  aria-pressed={followed?.id === person.id}
                  onClick={() => {
                    if (followed?.id === person.id) following.stop();
                    else following.follow(person);
                    setOpen(false);
                  }}
                >
                  <Avatar person={person} />
                  {`Follow ${person.name}`}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function Avatar({ person: { name, color } }: { person: Person }) {
  return (
    <span className={styles.avatar} style={{ backgroundColor: color }} aria-hidden="true">
      {[...name][0]?.toUpperCase()}
    </span>
  );
}
