import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { keepEdits } from './keepEdits';

const loaded = {
  'radarr-1': { managed: true, presets: ['hd'] },
  'sonarr-1': { managed: false, presets: [] as string[] },
};

describe('keepEdits', () => {
  it('starts from what was loaded', () => {
    assert.deepEqual(keepEdits(null, undefined, loaded), loaded);
  });

  it('keeps an unsaved edit when the settings load again', () => {
    const edited = {
      ...loaded,
      'radarr-1': { managed: true, presets: ['hd', 'uhd'] },
    };
    assert.deepEqual(
      keepEdits(edited, loaded, structuredClone(loaded)),
      edited
    );
  });

  it('takes a change from elsewhere to what was not edited', () => {
    const now = { ...loaded, 'sonarr-1': { managed: true, presets: ['hd'] } };
    assert.deepEqual(keepEdits(structuredClone(loaded), loaded, now), now);
  });

  it('follows servers added and removed', () => {
    const now = { 'radarr-2': { managed: false, presets: [] as string[] } };
    assert.deepEqual(
      keepEdits<Record<string, object>>(loaded, loaded, now),
      now
    );
  });
});
