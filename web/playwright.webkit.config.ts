import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * Opt-in WebKit (Safari engine) run of the camera-free journey, the sample gallery, the
 * inference worker and the 320 px layout check at phone sizes:
 * `npx playwright install webkit` once, then `npm run e2e:webkit`.
 * Playwright's WebKit is not iOS Safari: no iOS browser chrome, permission prompts or
 * camera. On Windows it has no media stack at all, so camera tests stay Chromium-only.
 */
const testMatch = /(journey|samples)\.spec\.ts/;

export default defineConfig({
  ...base,
  projects: [
    { name: 'webkit-iphone-se', testMatch, use: { ...devices['iPhone SE'] } },
    { name: 'webkit-iphone-15', testMatch, use: { ...devices['iPhone 15'] } },
  ],
});
