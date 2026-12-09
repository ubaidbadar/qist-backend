import { S3Client } from 'bun';
import { env } from '../config/env';
import { AppError } from '../lib/errors';

import { localScanner } from './local_processor';
import { cloudinaryReady, cloudStream, cloudWrite, cloudRemove, isCloudKey } from './cloudinary';

export interface DocumentStorage {
  write(key: string, file: Blob, contentType: string): Promise<void>;
  read(key: string): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
}
let storage: DocumentStorage | undefined;
function privateBucketReady() {
  return env.DOCUMENTS_R2_BUCKET && env.R2_ACCOUNT_ID &&
    env.DOCUMENTS_R2_ACCESS_KEY_ID && env.DOCUMENTS_R2_SECRET_ACCESS_KEY;
}
export function documentObjectsAvailable() {
  return Boolean(storage || cloudinaryReady() || privateBucketReady());
}
export function documentStorageReady() {
  const scanner = env.DOCUMENT_PROCESSOR_URL || env.DOCUMENT_PROCESSOR_SECRET
    ? env.DOCUMENT_PROCESSOR_URL && env.DOCUMENT_PROCESSOR_SECRET
    : localScanner();
  return Boolean(storage || (documentObjectsAvailable() && scanner));
}
export function getDocumentStorage(): DocumentStorage {
  if (storage) return storage;
  const client = () => {
    if (!privateBucketReady()) throw new AppError('SERVICE_UNAVAILABLE', 503, 'Private document storage is unavailable.');
    return new S3Client({
      bucket: env.DOCUMENTS_R2_BUCKET,
      endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      accessKeyId: env.DOCUMENTS_R2_ACCESS_KEY_ID,
      secretAccessKey: env.DOCUMENTS_R2_SECRET_ACCESS_KEY,
    });
  };
  return {
    async write(key, file, type) {
      if (isCloudKey(key)) return cloudWrite(key, file);
      await client().file(key).write(file, { type });
    },
    async read(key) {
      const chunks: Uint8Array[] = [];
      let length = 0;
      for await (const chunk of isCloudKey(key) ? await cloudStream(key) : client().file(key).stream()) {
        length += chunk.byteLength;
        if (length > 10 * 1024 * 1024) throw new Error('Private object exceeds its size limit');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },
    async remove(key) {
      if (isCloudKey(key)) return cloudRemove(key);
      await client().file(key).delete();
    },
  };
}
/** Dependency injection is test-only; production cannot enable a permissive scanner or in-memory bucket. */
export function setDocumentRuntimeForTests(next?: { storage: DocumentStorage }) {
  if (env.NODE_ENV !== 'test') throw new Error('Test runtime is unavailable');
  storage = next?.storage;
}
