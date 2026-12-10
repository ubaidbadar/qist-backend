import { processLocally } from './local_processor';
import { cloudKey, isCloudKey } from './cloudinary';
import { createHash } from 'node:crypto';
import { Document, DocumentQuota } from '../models/document';
import { acrossTenants } from '../db/tenant_guard';
import { env } from '../config/env';
import { getDocumentStorage, documentObjectsAvailable } from './storage';
import { withTransaction } from '../db/transaction';
import { cleanDocuments } from './cleanup';
import { UnsafeDocumentError } from './errors';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
let processing:
  | ((data: Uint8Array) => Promise<{ bytes: Uint8Array; preview?: Uint8Array; contentType: string }>)
  | undefined;
export function setDocumentProcessorForTests(next?: typeof processing) {
  if (env.NODE_ENV !== 'test') throw new Error('Test only');
  processing = next;
}
async function processBytes(bytes: Uint8Array) {
  if (processing) return processing(bytes);
  return processLocally(bytes);
}
/** Durable DB leases, immutable output keys, no processing on the finance/check-in path. */
export async function runDocumentJobs() {
  if (!documentObjectsAvailable()) return;
  const storage = getDocumentStorage();
  for (let count = 0; count < 3; count++) {
    const now = new Date();
    const doc = await acrossTenants(
      Document.findOneAndUpdate(
        {
          processing: 'processing',
          attempts: { $lt: 5 },
          $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }],
        },
        { $set: { leaseUntil: new Date(Date.now() + 120_000) }, $inc: { attempts: 1 } },
        { returnDocument: 'after' },
      ).select('+sourceKey +sourceHash'),
    );
    if (!doc) break;
    const pathPrefix = `${doc.orgId}/${doc._id}/${crypto.randomUUID()}`;
    const prefix = doc.sourceKey && isCloudKey(doc.sourceKey) ? cloudKey(pathPrefix) : pathPrefix;
    const key = `${prefix}/original`;
    const previewKey = `${prefix}/preview`;
    try {
      await Document.updateOne(
        { _id: doc._id, orgId: doc.orgId, leaseUntil: doc.leaseUntil },
        { $addToSet: { garbageKeys: { $each: [key, previewKey] } } },
      );
      if (!doc.sourceKey || !doc.sourceHash) throw new Error('Missing upload');
      const bytes = await storage.read(doc.sourceKey);
      if (bytes.length !== doc.bytes || digest(bytes) !== doc.sourceHash)
        throw new UnsafeDocumentError('The upload changed. Please upload it again.');
      const result = await processBytes(bytes);
      await storage.write(key, new Blob([result.bytes]), result.contentType);
      if (result.preview) await storage.write(previewKey, new Blob([result.preview]), 'image/jpeg');
      const updated = await Document.updateOne(
        { _id: doc._id, orgId: doc.orgId, processing: 'processing', leaseUntil: doc.leaseUntil },
        {
          $set: {
            processing: 'ready',
            storedKey: key,
            previewKey: result.preview ? previewKey : null,
            storedHash: digest(result.bytes),
            previewHash: result.preview ? digest(result.preview) : null,
            contentType: result.contentType,
            feedback: '',
            leaseUntil: null,
          },
          $pull: { garbageKeys: { $in: [key, previewKey] } },
          $inc: { version: 1 },
        },
      );
      if (!updated.modifiedCount) {
        await storage.remove(key);
        if (result.preview) await storage.remove(previewKey);
      }
    } catch (error) {
      await Promise.allSettled([storage.remove(key), storage.remove(previewKey)]);
      const rejected = error instanceof UnsafeDocumentError;
      const terminal = rejected || doc.attempts >= 5;
      await withTransaction(async () => {
        const updated = await Document.updateOne(
          { _id: doc._id, orgId: doc.orgId, processing: 'processing', leaseUntil: doc.leaseUntil },
          {
            $set: {
              processing: rejected ? 'rejected' : terminal ? 'failed' : 'processing',
              replacementOpen: terminal ? false : doc.replacementOpen,
              ...(terminal ? { quotaCounted: false } : {}),
              feedback: rejected
                ? 'This file could not pass the safety check. Upload a readable copy.'
                : 'File checks are delayed. Please try again later.',
              leaseUntil: new Date(Date.now() + 60_000),
            },
            $inc: { version: 1 },
          },
        );
        if (updated.modifiedCount && terminal && doc.quotaCounted)
          await DocumentQuota.updateOne(
            { _id: `${doc.orgId}:${doc.contractId ?? doc.customerId}`, orgId: doc.orgId, count: { $gt: 0 } },
            { $inc: { count: -1 } },
          );
      });
    }
  }
  await cleanDocuments(storage);
}
