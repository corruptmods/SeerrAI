import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onClickOutside } from './useClickOutside';

const elementWith = (inside: boolean) => ({
  current: { contains: () => inside } as unknown as HTMLElement,
});

describe('onClickOutside', () => {
  it('stops listening, so a later callback is called alone', () => {
    const body = new EventTarget() as HTMLElement;
    const calls: string[] = [];
    const stop = onClickOutside(body, elementWith(false), () =>
      calls.push('first')
    );
    stop();
    onClickOutside(body, elementWith(false), () => calls.push('second'));
    body.dispatchEvent(new Event('click'));
    assert.deepEqual(calls, ['second']);
  });

  it('ignores clicks inside', () => {
    const body = new EventTarget() as HTMLElement;
    let calls = 0;
    onClickOutside(body, elementWith(true), () => calls++);
    body.dispatchEvent(new Event('click'));
    assert.equal(calls, 0);
  });
});
