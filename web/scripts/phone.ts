/**
 * Serve the production build over HTTPS on your local network so a phone on the same
 * Wi-Fi can open it and use the camera (browsers require https for camera access).
 * Cross-platform (Windows/macOS/Linux):  npm run phone   [-- --mode evaluation]
 * The certificate is self-signed: accept the warning once on the phone.
 */
import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { port: { type: 'string', default: '4443' }, mode: { type: 'string' } }, strict: false });
const port = String(values.port);
const query = values.mode ? `?mode=${values.mode}` : '';
const shell = process.platform === 'win32';
const env = { ...process.env, RIPECHECK_HTTPS: '1' };

const run = (cmd: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'inherit', shell, env });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
  });

await run('npm', ['run', 'build']);
const lan = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => `https://${i!.address}:${port}/${query}`);
console.log(`\nOpen on your phone (same Wi-Fi):\n  ${lan.join('\n  ') || '(no LAN address found)'}\n`);
await run('npx', ['vite', 'preview', '--host', '--strictPort', '--port', port]);
