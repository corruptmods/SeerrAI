import {
  EVERY_SEASON,
  canAnswer,
  complaintIn,
  leavesOut,
  namesOnlySome,
  namesSpecials,
  onlyNames,
  plainRequest,
  requestIn,
  saysAll,
  saysYes,
  seasonNames,
  seasonsIn,
} from '@server/lib/autofix/scope';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('Auto-fix: how much a report covers', () => {
  it('reads several seasons however they are said', () => {
    for (const [text, seasons] of [
      ['Replace season 1, 2, and 3', [1, 2, 3]],
      ['seasons 1 and 3 are bad', [1, 3]],
      ['seasons 2-4', [2, 3, 4]],
      ['season 1 to 3', [1, 2, 3]],
      ['season 1 and season 2', [1, 2]],
      ['S01-S03', [1, 2, 3]],
      ['s1, s2 & s5', [1, 2, 5]],
      ['season 2', []],
      ['S02E05', []],
      ['season 2, 3 episodes have no sound', []],
      ['season 2 and it has no sound', []],
      ['all of it', []],
      ['season 2, 5.1 audio is missing', []],
      ['Season 3, 10 minutes in it freezes', []],
      ['season 1 and 2, 24 fps', [1, 2]],
    ] as const) {
      assert.deepEqual(seasonsIn(text), seasons, text);
    }
    assert.equal(seasonNames([2]), 'season 2');
    assert.equal(seasonNames([1, 2, 3]), 'seasons 1, 2 and 3');
    assert.equal(seasonNames('all'), 'every season');
  });

  it('tells every season from one', () => {
    for (const text of [
      'Replace all the seasons',
      'every season',
      'the whole series',
      'all 3 seasons',
    ]) {
      assert.ok(EVERY_SEASON.test(text), text);
    }
    for (const text of ['the whole season', 'all of season 2', 'season 1']) {
      assert.ok(!EVERY_SEASON.test(text), text);
    }
  });

  it('tells some episodes from all of them', () => {
    for (const text of [
      'a few episodes have no sound',
      'one episode is bad',
      'the last episode',
      'some of them have no sound',
      'episodes 3 and 4',
      'S03E01 has no sound',
      'the finale stutters',
    ]) {
      assert.ok(namesOnlySome(text), text);
    }
    for (const text of [
      'The sound is out of sync',
      'this show has no sound',
      'a loud hum the whole time',
    ]) {
      assert.ok(!namesOnlySome(text), text);
    }
  });

  it('acts on a reply that asks, not on talk about it', () => {
    for (const text of [
      'Replace them all',
      'please replace them all',
      'Can you redownload season 2?',
      'Yes, replace them all',
      'The sound was off. Replace it please',
      'they all need to be replaced',
      'ok replace everything',
      'let’s replace the lot',
    ]) {
      assert.equal(requestIn(text)?.replace, true, text);
    }
    assert.equal(requestIn('try again')?.replace, false);
    assert.equal(requestIn('fix it please')?.replace, false);
    for (const text of [
      'I replaced them all',
      'don’t replace them',
      'please do not replace them all',
      'did you replace them all?',
      'why replace them all?',
      'I will replace them all tomorrow',
      'I need to fix this tomorrow',
      'No need to replace it',
      'It was replaced already',
      'thanks!',
      'Looks good',
      'I need to look at this',
    ]) {
      assert.equal(requestIn(text), undefined, text);
    }
  });

  it('replaces files only for a request that says nothing else', () => {
    for (const text of [
      'Replace them all',
      'please replace them all',
      'Can you redownload season 2?',
      'Yes, replace them all',
      'The sound was off. Replace it please',
      'they all need to be replaced',
      'Season 2 needs replacing',
      'I want all of it replaced',
      'ok replace everything',
      'let’s replace the lot',
      'Just replace season 2',
      'replace seasons 1, 2 and 3 with another version',
      'Replace S02E05',
    ]) {
      assert.equal(plainRequest(text)?.replace, true, text);
    }
    for (const text of ['try again', 'Please try it again', 'fix them all']) {
      assert.equal(plainRequest(text)?.replace, false, text);
    }
    for (const text of [
      'Can you try it again?',
      'Can you try playing it again now?',
      'Can you try it again on your side and tell me?',
      'Please restart Plex and try again',
      'Should be fixed now, please try again',
      'Please try playing it again on another device',
      'Could you search for it again in the app?',
      'Please fix your TV’s audio settings first',
      'Could you replace the HDMI cable?',
      'I replaced them all',
      'I need to fix it',
      'It was replaced already',
      'Would you like it replaced?',
      'would you like them all replaced',
      'Replace it?',
      'Is it fixed now?',
      'please try',
      'Replace them all except season 2',
      'don’t replace them',
      'thanks!',
    ]) {
      assert.equal(plainRequest(text), undefined, text);
    }
    assert.ok(onlyNames('all of them'));
    assert.ok(!onlyNames('all of it was fine last week'));
  });

  it('knows what a report leaves out, or calls fine', () => {
    for (const text of [
      'Replace them all except season 2',
      'everything but the first season',
      'all of it, not season 2',
      'every season apart from the last',
    ]) {
      assert.ok(leavesOut(text), text);
    }
    for (const text of [
      'all of it but mostly the sound',
      'Everything works except the audio',
      'No sound except some crackling',
    ]) {
      assert.ok(!leavesOut(text), text);
    }

    const of = (text: string) => {
      const { words, mixed } = complaintIn(text);
      return [seasonsIn(words), mixed];
    };
    const report = 'Seasons 1 to 2 are fine but season 3 has no sound';
    assert.deepEqual(of(report), [[], true]);
    assert.match(complaintIn(report).words, /season 3/);
    assert.deepEqual(of('Seasons 1 and 3 have no sound. Video is fine.'), [
      [1, 3],
      false,
    ]);
    assert.deepEqual(of('Seasons 1, 2 and 3 are not working'), [
      [1, 2, 3],
      false,
    ]);
    assert.ok(namesSpecials('The specials have no sound'));
    assert.ok(!namesSpecials('every season and the specials'));
    assert.ok(!namesSpecials('the special effects look off'));
  });

  it('takes a short answer, and not that it is all right now', () => {
    assert.ok(saysAll('all of them'));
    assert.ok(saysAll('Every one'));
    assert.ok(!saysAll('nothing at all'));
    assert.ok(canAnswer('all of them', true));
    assert.ok(canAnswer('S02E05 isn’t working', false));
    for (const text of [
      'they are all good now, thanks',
      'all fixed',
      'I am watching all of it again tonight',
      `${'It goes on '.repeat(20)} all of it`,
    ]) {
      assert.ok(!canAnswer(text, true), text);
    }
    assert.ok(!canAnswer('all of them?', true));
    assert.ok(!canAnswer('I watched all of them', true));
    assert.ok(!canAnswer('not S02E05', false));
    for (const text of ['yes', 'Yes please', 'go ahead', 'Approved, thanks!']) {
      assert.ok(saysYes(text), text);
    }
    for (const text of [
      'yesterday it broke',
      'yes but don’t',
      'no',
      'Ok, thanks',
      'Ok, thanks for reporting',
      'Please send me a screenshot',
      'Please wait',
      'Please hold off',
      'Sure, which episode is it?',
      'Sure, looking into it',
      'Okay but only season 2',
      'Yes I saw that too',
      'Go to Settings and pick another audio track',
    ]) {
      assert.ok(!saysYes(text), text);
    }
  });

  it('reads long text in good time, whatever is in it', () => {
    const long = [
      ' '.repeat(50_000),
      'season 1, '.repeat(8_000),
      's1 and '.repeat(8_000),
      'please '.repeat(8_000),
      'try try '.repeat(8_000),
      'some of the '.repeat(5_000),
      'needs all '.repeat(5_000),
    ];
    for (const text of long) {
      const at = performance.now();
      seasonsIn(text);
      namesOnlySome(text);
      requestIn(text);
      saysAll(text);
      saysYes(text);
      canAnswer(text, true);
      EVERY_SEASON.test(text);
      plainRequest(text);
      leavesOut(text);
      complaintIn(text);
      namesSpecials(text);
      assert.ok(performance.now() - at < 1000, text.slice(0, 20));
    }
  });
});
