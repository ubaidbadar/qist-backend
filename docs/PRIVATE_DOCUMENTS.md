# Private customer and contract documents

Uploads are disabled per retailer by default. No document is sent to the public APK bucket. Existing check-in, lock/unlock and payment paths do not call the document processor.

## Cloudinary on the existing Bun service

The portal can upload directly into authenticated Cloudinary storage. The API accepts either the server-side `CLOUDINARY_URL` or `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`. Keep those credentials on the backend. No unsigned preset is required. Set the retailer's document policy and retention notice before enabling uploads.

No antivirus, remote processor, additional HTTP service or container is required. The existing Bun service validates supported file formats in a short-lived parser process with bounded execution time. Cloudinary credentials are sufficient for storage readiness; retailer document policy and access permissions still apply. Test a synthetic photo and PDF before rollout. File validation is not malware scanning and cannot guarantee that a file is safe.

The API issues an immutable authenticated upload ID bound to the authorized document. The browser sends the file to Cloudinary and submits its size and SHA-256 to Qist. The worker reads the private file, checks both values and validates the content before enabling download or review. Existing R2 keys retain their storage routing. The Android and older portal upload endpoints remain supported.

## Alternative private R2 storage

Existing private R2 objects remain supported. Use a dedicated private bucket, not the public APK bucket, with public access disabled. Configure `DOCUMENTS_R2_BUCKET`, `DOCUMENTS_R2_ACCESS_KEY_ID`, `DOCUMENTS_R2_SECRET_ACCESS_KEY` and `R2_ACCOUNT_ID` if needed. No remote processor settings are needed.

In owner Settings → Documents, choose the retention notice and enable uploads. Existing deployments that have not yet migrated guarantor IDs should run `bun scripts/migrate_guarantor_ids.ts` after the normal database backup. Test uploads, review, access control and deletion before rollout.

## Data flow and access

The API creates a tenant-bound, idempotent upload intent. The caller explicitly confirms permission to share the file. It streams a bounded file into a private quarantine object; it cannot create a public URL or mark it accepted. The job uses DB leases, verifies the source SHA-256, and runs bounded local image/PDF validation. Complete image/PDF parsing must succeed. Images are re-encoded with metadata removed and a small preview; PDFs retain their bytes after format/action checks, so digital signatures are not altered. Only checked files become readable; authenticated downloads verify the immutable file or preview hash again. File validation reduces risk; it does not prove a document is authentic or detect all malicious content. No antivirus scanning is performed. PDF previews are not embedded in browser HTML. No OCR, automatic identity verification, public links or third-party document scanning is included.

Staff may submit. Owners/managers review and retrieve files within authorized branches. Customers select a plan/retailer and may retrieve only their own permitted submissions. Staff-uploaded documents are not automatically shared to customer accounts. Ordinary staff have upload and status access; file content is restricted to owners/managers because an uploader can mislabel an identity scan as a warranty or phone-box image. Guarantor identity scans require a specific staff request for customer submission and are never downloadable by customers. Every content request rechecks ownership/session and is audited. No original filenames, CNIC values, tokens or bucket keys are returned in metadata or audit summaries. Accepted means staff review only.

Replacements are immutable new versions. The original remains accessible until the replacement is accepted; acceptance atomically supersedes it and releases its active-file quota. Reviews, removal and holds require a matching version. Owners may hold a document during a dispute; a hold blocks deletion and retention expiry. Only owners can remove that hold.

## Retention and recovery

The upload stores the disclosed policy snapshot. New policy settings do not silently shorten prior disclosures. Standalone customer identity records count retention from upload. Contract documents start counting when the scheduled job first observes completed/cancelled status, giving older contracts a full grace period. A hold suspends automatic expiry. Removing a mistaken customer revokes their document access unless a hold requires the customer record to stay.

The minute job processes at most three files, with five bounded attempts and exponential client retries. Monitor queue age and provision additional workers only after preserving the leases and private processor resource limits. Old unfinished intents expire after a day. Failed/rejected file checks expire after 30 days. Removing a file revokes access immediately; private-object purge retries until successful. Raw quarantine images are removed after normalization. Deletion intents also track uncertain writes, so a storage outage does not discard cleanup keys. Inspect durable `garbageKeys`, unpurged deleted records and processing age without logging object content. Keep R2 backup/version retention consistent with the displayed notice; this application cannot delete independent operator backups.

Customer uploads use Android system photo/document pickers, encrypted backup-excluded copies, connectivity-constrained WorkManager and session-bound idempotency keys. No broad media/storage permission is requested. Sign-out cancels queued work and deletes copies. Android may defer work; queued is never displayed as accepted.

## Verification and rollout limits

Integration tests use a throwaway Mongo replica-set database and an in-memory storage adapter. Parser tests decode real synthetic images and verify local parsing without a scanner. These do not prove actual Cloudinary or R2 permissions, host isolation, OEM background scheduling or physical Android behavior. Validate those in the target environment before enabling production uploads. Publish updated Play Data safety disclosures for optional photos/files, identity information, account identifiers and retailer sharing when releasing this feature. No live identity documents should be used as test fixtures.

Primary references: [OWASP file uploads](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html), [Android photo picker](https://developer.android.com/training/data-storage/shared/photo-picker), [WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent), [R2 public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/), [Sharp](https://sharp.pixelplumbing.com/api-constructor/), [PDF.js](https://mozilla.github.io/pdf.js/api/).
