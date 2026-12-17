// One colour per category group. Groups are the person's own and have no colour column, so the five the
// design names keep theirs and any other takes the next one of the rest, in the order given.

const token = (name: string) => `var(--tintora-${name})`;
const mix = (a: string, b: string) => `color-mix(in srgb, ${token(a)}, ${token(b)})`;

export const GROUP_PALETTE = [
  token("color-sleep"),
  token("color-accent"),
  token("chart-axis"),
  token("color-steps"),
  token("color-heart"),
  token("color-planned"),
  mix("color-sleep", "color-heart"),
  mix("color-steps", "color-sleep"),
  mix("color-accent", "color-ink"),
];

const NAMED = ["Moradia", "Alimentação", "Lazer", "Transporte", "Saúde"]; // the first five colours, in this order

// Other groups start after the named five, so the default nine all differ; the tenth comes back to the first colour.
const REST = [...GROUP_PALETTE.slice(NAMED.length), ...GROUP_PALETTE.slice(0, NAMED.length)];

/** `names` ordered by group id (getExpenseGroupNames), so a newer group never changes an older one's colour. */
export function groupColors(names: string[]): Record<string, string> {
  let others = 0;
  return Object.fromEntries(
    names.map((name) => {
      const named = NAMED.indexOf(name);
      return [name, named >= 0 ? GROUP_PALETTE[named] : REST[others++ % REST.length]];
    }),
  );
}
