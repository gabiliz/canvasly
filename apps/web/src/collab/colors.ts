/**
 * Dark enough for white text (4.5:1) and light enough to be seen on the dark board (3:1). The test
 * checks both.
 */
export const PERSON_COLORS = [
  '#d32f2f',
  '#c2410c',
  '#946200',
  '#4d7c0f',
  '#15803d',
  '#0f766e',
  '#0e7490',
  '#2563eb',
  '#6d5ae6',
  '#9333ea',
  '#c026d3',
  '#d6246e',
] as const;

/** The same person has the same color for everyone, without anyone having to agree on it. */
export function personColor(userId: string): string {
  let hash = 0;
  for (const character of userId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return PERSON_COLORS[hash % PERSON_COLORS.length] as string;
}
