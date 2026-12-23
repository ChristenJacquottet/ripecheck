import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Ensures the synthetic fake-camera video exists and the production build is present. */
export default function globalSetup(): void {
  const web = fileURLToPath(new URL('..', import.meta.url));
  if (!existsSync(`${web}/e2e/.generated/illustration.png`)) {
    execFileSync('node', ['--experimental-strip-types', 'scripts/make-fake-camera.ts'], { cwd: web, stdio: 'inherit' });
  }
  if (!existsSync(`${web}/dist/index.html`)) {
    throw new Error('No production build found. Run `npm run build` before `npm run e2e`.');
  }
}
