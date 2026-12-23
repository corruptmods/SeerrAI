import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  START_PAGES,
  listProgress,
  pagesOnScreen,
  returnedPagesReady,
} from './discoverPages';

const page = (totalPages: number, totalResults = totalPages * 20) => ({
  totalPages,
  totalResults,
});

describe('listProgress', () => {
  it('shows the first page while the rest it starts with are asked for', () => {
    const progress = listProgress({
      pages: [page(40)],
      loadingFirst: false,
      size: 1,
      titlesShown: 20,
      shortPages: false,
    });
    assert.equal(progress.starting, true);
    assert.equal(progress.isEmpty, false);
  });

  it('is not empty while those pages are still to come, all hidden so far', () => {
    const progress = listProgress({
      pages: [page(40)],
      loadingFirst: false,
      size: START_PAGES,
      titlesShown: 0,
      shortPages: false,
    });
    assert.equal(progress.isEmpty, false);
    assert.equal(progress.isReachingEnd, false);
  });

  it('is empty once they are in and none is left to show', () => {
    const progress = listProgress({
      pages: [page(40), page(40), page(40)],
      loadingFirst: false,
      size: START_PAGES,
      titlesShown: 0,
      shortPages: false,
    });
    assert.equal(progress.starting, false);
    assert.equal(progress.isEmpty, true);
  });

  it('asks for no more pages than the list has', () => {
    const progress = listProgress({
      pages: [page(2, 31), page(2, 31)],
      loadingFirst: false,
      size: START_PAGES,
      titlesShown: 31,
      shortPages: false,
    });
    assert.equal(progress.starting, false);
    assert.equal(progress.isReachingEnd, true);
  });

  it('keeps going past a short page in the middle of a list', () => {
    const progress = listProgress({
      pages: [page(300, 5990), page(300, 5990), page(300, 5990)],
      loadingFirst: false,
      size: START_PAGES,
      titlesShown: 52,
      shortPages: false,
    });
    assert.equal(progress.isReachingEnd, false);
  });

  it('ends at the last page the server counts', () => {
    const progress = listProgress({
      pages: [page(3, 300), page(3, 300), page(3, 300)],
      loadingFirst: false,
      size: START_PAGES,
      titlesShown: 60,
      shortPages: false,
    });
    assert.equal(progress.isReachingEnd, true);
  });

  it('has nothing more when the first page failed', () => {
    const progress = listProgress({
      pages: undefined,
      loadingFirst: false,
      size: 1,
      titlesShown: 0,
      shortPages: false,
    });
    assert.equal(progress.isEmpty, true);
    assert.equal(progress.isReachingEnd, true);
  });

  it('is neither empty nor ended while the first page loads', () => {
    const progress = listProgress({
      pages: undefined,
      loadingFirst: true,
      size: 1,
      titlesShown: 0,
      shortPages: false,
    });
    assert.deepEqual(progress, {
      starting: false,
      isEmpty: false,
      isReachingEnd: false,
    });
  });
});

describe('returnedPagesReady', () => {
  const six = page(6, 119);

  it('waits for the pages it had, asked for but not here yet', () => {
    const returned = { size: 6, wanted: 6 };
    const { isReachingEnd } = listProgress({
      pages: [six, six, six],
      loadingFirst: false,
      size: 6,
      titlesShown: 60,
      shortPages: false,
    });
    assert.equal(isReachingEnd, true);
    assert.equal(
      returnedPagesReady({
        pages: [six, six, six],
        isReachingEnd,
        ...returned,
      }),
      false
    );
    assert.equal(
      returnedPagesReady({
        pages: [six, six, six, six, six, six],
        isReachingEnd,
        ...returned,
      }),
      true
    );
  });

  it('does not wait for pages the list no longer has', () => {
    assert.equal(
      returnedPagesReady({
        pages: [page(2), page(2)],
        size: 3,
        wanted: 5,
        isReachingEnd: true,
      }),
      true
    );
  });

  it('waits while there are more to ask for', () => {
    assert.equal(
      returnedPagesReady({
        pages: [page(40), page(40), page(40)],
        size: 3,
        wanted: 5,
        isReachingEnd: false,
      }),
      false
    );
  });
});

describe('pagesOnScreen', () => {
  it('is one page for a phone, and as many as a large screen shows', () => {
    assert.equal(pagesOnScreen({ width: 390, height: 844 }), 1);
    assert.equal(pagesOnScreen({ width: 1920, height: 1080 }), 2);
    assert.equal(pagesOnScreen({ width: 3840, height: 2160 }), START_PAGES);
  });

  it('allows for titles left out', () => {
    assert.equal(pagesOnScreen({ width: 390, height: 844 }, true), 2);
  });
});
