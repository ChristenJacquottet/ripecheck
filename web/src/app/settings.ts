/**
 * Per-device preferences, kept in localStorage (a convenience only: every read and write
 * is guarded, and the app works with defaults if storage is unavailable).
 */
import { useCallback, useState } from 'react';

export interface Settings {
  /** Run the model continuously on the reticle while the camera is open. */
  liveScan: boolean;
  /** Minimum time between live analyses, ms. */
  liveIntervalMs: number;
  /** Analyse straight after capture or upload. */
  autoAnalyse: boolean;
  /** Show timings, crop and model details over the camera and result. */
  debug: boolean;
  /** Ask for a fruit ID and keep a local log of results for field tests. */
  fieldMode: boolean;
  /** Reticle side as a share of the viewfinder's short side. */
  reticle: number;
  /** Capture automatically once the live reading is steady and the photo quality is OK. */
  autoCapture: boolean;
  /** After a result, offer to scan the other side and combine both views. */
  secondView: boolean;
  /** Show raw model scores, crop numbers and other tester details by default. */
  testerMode: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  liveScan: true,
  liveIntervalMs: 400,
  autoAnalyse: true,
  debug: false,
  fieldMode: false,
  reticle: 0.62,
  autoCapture: true,
  secondView: true,
  testerMode: false,
};

const KEY = 'ripecheck.settings.v1';

export function parseSettings(raw: string | null): Settings {
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof Settings, unknown>>;
    const bool = (k: keyof Settings) => (typeof v[k] === 'boolean' ? (v[k] as boolean) : (DEFAULT_SETTINGS[k] as boolean));
    const num = (k: keyof Settings, min: number, max: number) => {
      const n = v[k];
      return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : (DEFAULT_SETTINGS[k] as number);
    };
    return {
      liveScan: bool('liveScan'),
      liveIntervalMs: num('liveIntervalMs', 150, 3000),
      autoAnalyse: bool('autoAnalyse'),
      debug: bool('debug'),
      fieldMode: bool('fieldMode'),
      reticle: num('reticle', 0.3, 0.9),
      autoCapture: bool('autoCapture'),
      secondView: bool('secondView'),
      testerMode: bool('testerMode'),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function load(): Settings {
  try {
    return parseSettings(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(load);
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable: keep in memory */
      }
      return next;
    });
  }, []);
  return [settings, update] as const;
}
