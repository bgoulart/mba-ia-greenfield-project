---
libs:
  bullmq:
    version: "^5.81.6"
    context7_id: null
    fetched_at: "2026-12-21"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: null
    fetched_at: "2026-12-21"
  "@aws-sdk/client-s3":
    version: "^3.1195.0"
    context7_id: null
    fetched_at: "2026-12-21"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1195.0"
    context7_id: null
    fetched_at: "2026-12-21"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T17:42:22-03:00"
---

# phase-03-videos — Library References

**Context7 was not available** (not configured in `.mcp.json` nor in the session). These notes come from the official documentation pages cited below, the installed packages and the tests of this phase. This file was written at the close of the phase, not during `plan-resolve`.

## bullmq

**Source:** <https://docs.bullmq.io/guide/retrying-failing-jobs>, <https://docs.bullmq.io/guide/jobs/job-ids>. Used by `phase-03-videos/TD-01` and `TD-07`.

**Version:** pinned to 5.x. BullMQ 6 makes `ioredis` an optional peer and removes APIs (<https://docs.bullmq.io/guide/migrations/migrate-from-v5-to-v6>); the online docs already describe v6.

```typescript
await queue.add('video.process', { videoId }, {
  jobId: videoId,
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
});
```

- A job whose `jobId` still exists in the queue (failed ones included) is not added again. Custom ids cannot contain `:` nor be integers only.
- Exponential delay is `2^(attemptsMade - 1) * delay`.
- Redis must run with `maxmemory-policy noeviction`.

## @nestjs/bullmq

**Source:** <https://docs.nestjs.com/techniques/queues>. Pinned to 11.x, matching NestJS 11 (12.x is ESM-only).

- `BullModule.forRootAsync` returns `{ connection, prefix }`; `BullModule.registerQueue({ name })`.
- Producer: `@InjectQueue(name)`. Consumer: `@Processor(name)` on a class that extends `WorkerHost`, registered as a provider.
- `@OnWorkerEvent('failed')` fires on every failed attempt; compare `job.attemptsMade` with `job.opts.attempts` to detect the last one.

## @aws-sdk/client-s3

**Source:** installed package types and the integration tests against RustFS. Used by `phase-03-videos/TD-09`.

- Commands used: multipart (`Create`, `UploadPart`, `Complete`, `Abort`), `HeadObject`, `PutObject`, `HeadBucket`, `CreateBucket`, `PutBucketCors`, `PutBucketLifecycleConfiguration`.
- `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'` are mandatory here: with the default, pre-signed `UploadPart` URLs carry a CRC32 and the server answers `400 BadDigest`. Verified by test (TD-09 revision); not found in the documentation pages consulted.
- `forcePathStyle: true` for the local S3-compatible server.

## @aws-sdk/s3-request-presigner

**Source:** <https://github.com/aws/aws-sdk-js-v3/blob/main/packages/s3-request-presigner/README.md>.

```typescript
const url = await getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), {
  expiresIn: 300,
});
```

- `expiresIn` is in seconds (default 900). The signed URL embeds the endpoint host, so client URLs are signed with the public endpoint.
