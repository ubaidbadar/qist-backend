import { readFile, writeFile } from 'node:fs/promises';
import { validateDocument } from './validate_file';
import { UnsafeDocumentError } from './errors';

if (import.meta.main) {
  try {
    const result = await validateDocument(new Uint8Array(await readFile('source')));
    if (!result.bytes.length || result.bytes.length > 10 * 1024 * 1024 || (result.preview?.length ?? 0) > 1024 * 1024)
      throw new UnsafeDocumentError('Document exceeds its size limit');
    await writeFile('checked', result.bytes, { mode: 0o600 });
    if (result.preview) await writeFile('preview', result.preview, { mode: 0o600 });
  } catch (error) {
    process.exit(error instanceof UnsafeDocumentError ? 42 : 1);
  }
}
