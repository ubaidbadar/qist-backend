import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { UnsafeDocumentError } from './errors';

/** Each document gets a private directory and a short-lived parser without the API's credentials. */
export async function processLocally(bytes: Uint8Array) {
  const dir = await mkdtemp(join(tmpdir(), 'qist-check-'));
  try {
    const path = join(dir, 'source');
    await writeFile(path, bytes, { mode: 0o600 });
    const options = { cwd: dir, env: { PATH: '/usr/bin:/bin', HOME: dir },
      stdout: 'ignore', stderr: 'ignore', timeout: 45_000, killSignal: 'SIGKILL' } as const;
    const parser = fileURLToPath(new URL('./parse_local.ts', import.meta.url));
    const code = await Bun.spawn([process.execPath, parser], options).exited;
    if (code === 42) throw new UnsafeDocumentError('Unreadable document');
    if (code !== 0) throw new Error('Document parser unavailable');
    const result = await readFile(join(dir, 'checked'));
    if (result.subarray(0, 5).toString() === '%PDF-') return { bytes: result, contentType: 'application/pdf' };
    return { bytes: result, contentType: 'image/jpeg', preview: await readFile(join(dir, 'preview')) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
