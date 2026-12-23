import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const generated = (f: string) => fileURLToPath(new URL(`./e2e/.generated/${f}`, import.meta.url));
const fakeCamera = generated('green-scene.y4m');
// Override when 4173 is taken (a server already on the port is reused, whatever it serves).
const PORT = Number(process.env.RIPECHECK_E2E_PORT ?? 4173);

/**
 * E2E runs against the *production* build (vite preview), so the CSP and lazy runtime
 * loading are exercised exactly as shipped. Camera tests use Chromium's fake capture
 * device fed by a synthetic Y4M file — this proves the browser code path, NOT real
 * camera hardware (see docs/VERIFICATION.md for device checks).
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    trace: 'retain-on-failure',
    // The production build registers a service worker; tests opt in (e2e/offline.spec.ts) so
    // every other test sees the network, not a cache.
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'desktop',
      grepInvert: /@camera|@denied|@screenshots|@autocapture/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile',
      grepInvert: /@camera|@denied|@screenshots|@autocapture/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'fake-camera',
      grep: /@camera/,
      use: {
        ...devices['Pixel 7'],
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${fakeCamera}`] },
      },
    },
    {
      // A textured (illustrated) scene that passes the photo-quality checks: auto-capture.
      name: 'illustration-camera',
      grep: /@autocapture/,
      use: {
        ...devices['Pixel 7'],
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${generated('illustration.y4m')}`] },
      },
    },
    {
      name: 'camera-denied',
      grep: /@denied/,
      use: { ...devices['Pixel 7'], channel: 'chromium', launchOptions: { args: ['--use-fake-device-for-media-stream'] } },
    },
    {
      // README/VERIFICATION screenshots: `npm run e2e:screenshots`. Synthetic illustration feed.
      name: 'screenshots',
      grep: /@screenshots/,
      use: {
        ...devices['Pixel 7'],
        launchOptions: {
          args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${generated('illustration.y4m')}`],
        },
      },
    },
  ],
  webServer: {
    command: `npx vite preview --strictPort --port ${PORT} --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
