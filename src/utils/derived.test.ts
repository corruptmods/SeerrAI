import assert from 'node:assert/strict';
import { it } from 'node:test';
import { derivedFrom } from './derived';

it('works a response out once, and again for the next one', () => {
  let made = 0;
  const total = derivedFrom((source: { items: number[] } | undefined) => {
    made += 1;
    return (source?.items ?? []).length;
  });
  const first = { items: [1, 2] };
  assert.equal(total(undefined), 0);
  assert.equal(total(first), 2);
  assert.equal(total(first), 2);
  assert.equal(total(undefined), 0);
  assert.equal(made, 2);
  assert.equal(total({ items: [1] }), 1);
  assert.equal(made, 3);
});
