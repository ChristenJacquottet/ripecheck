import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings } from './settings';

describe('parseSettings', () => {
  it('falls back to defaults on missing or corrupt storage', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS);
  });
  it('keeps valid values, clamps numbers and ignores wrong types', () => {
    expect(parseSettings(JSON.stringify({ liveScan: false, liveIntervalMs: 5, reticle: 2, debug: 'yes' }))).toEqual({
      ...DEFAULT_SETTINGS,
      liveScan: false,
      liveIntervalMs: 150,
      reticle: 0.9,
    });
  });
});
