---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-21
scope_description: "Video upload and processing backend: S3-compatible object storage, background job queue, 10GB upload strategy, post-upload trigger, video worker (FFmpeg/ffprobe), unique video URL, streaming/download delivery, and video status lifecycle with failure handling."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — receives every decision: new `videos` module, storage client, queue producer, a separate worker entrypoint, the `videos` migration, and the new Compose services (object storage, queue broker, worker).
- `next-frontend/` — no TD in this document. Phase 03 is a backend-only phase: the video UI is explicitly out of scope, so no frontend technical choice is open. The upload/streaming contracts decided here are exposed through the API (OpenAPI) and will be consumed by a later frontend phase.

**Inherited constraints (not reopened):** NestJS 11 + TypeORM + PostgreSQL 17 (Phase 01); `@nestjs/config` + Joi + `registerAs` namespaced configs (Phase 01 TD-01..TD-04); class-validator DTOs, domain-exception filter and global `ThrottlerGuard` (Phase 02 TD-06..TD-08); global JWT guard with `@Public()` opt-out (Phase 02); everything runs in Docker and services are addressed by Compose service name, never `localhost`. Object storage is **S3-compatible by project decision** (`docs/diagrams/software-arch.mermaid`); what is open is how it is used and which local server implements it (TD-09).

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the queue as "TBD". The API must enqueue a processing job when an upload finishes, and a separate worker process must consume it with retries and a terminal failure state (TD-07). This is the main stack decision of the phase and it drives the Compose topology (a new service or none).

**Options:**

### Option A: BullMQ on Redis (`@nestjs/bullmq`)
- Redis-backed queue with first-class NestJS integration: `@nestjs/bullmq` provides queue injection for producers and the `@Processor` class for consumers. Per-job `attempts` and `backoff` (fixed or exponential) are built in; failed jobs stay inspectable.
- **Pros:** documented in the official NestJS "Queues" guide; retries/backoff/delays/concurrency out of the box; broker is a separate, visible Compose service; mature tooling (Bull Board) for inspection.
- **Cons:** adds Redis as new infrastructure; enqueue cannot share a DB transaction with the status update (dual-write window — mitigated with an idempotent `jobId = videoId` and a reconcile rule, see TD-03); `lockDuration`/stalled-job settings must be tuned for long jobs.

### Option B: RabbitMQ (`@nestjs/microservices` RMQ transport + `amqplib`)
- AMQP 0-9-1 broker with durable queues; consumers ack/nack messages; retry/dead-lettering is configured with dead-letter exchanges and TTL queues.
- **Pros:** real message broker with routing and DLX semantics; separate Compose service; protocol-level durability.
- **Cons:** retry-with-backoff is not a single option — it needs a hand-built DLX/TTL topology; the NestJS RMQ transport is oriented to microservice RPC/events, not job semantics (attempts, progress); heavier than the problem needs.

### Option C: pg-boss (job queue on PostgreSQL, `SKIP LOCKED`)
- Queue tables inside the existing PostgreSQL; workers fetch jobs with `SKIP LOCKED`; supports retries with exponential backoff and dead-letter queues.
- **Pros:** zero new infrastructure; enqueue can run inside the same DB transaction as the status change (no dual write); one fewer container.
- **Cons:** no first-party NestJS module; the queue is "just Postgres", so there is no separate queue service in Compose — weaker match to the acceptance criterion that queue, worker and storage are real services in the Compose stack; queue traffic shares the primary database.

**Recommendation:** Option A — BullMQ on Redis: it is the path documented by NestJS for background jobs, gives retries/backoff without hand-built topology, and adds a visible queue service to Compose as the phase requires. Option C is the lean alternative if avoiding Redis outweighs the Compose-visibility criterion; the choice is close, so confirm it consciously.

**Decision:** A (BullMQ on Redis)

---

## TD-02: Large-File Upload Strategy (up to 10GB)

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** The file must not be held by the API during transfer. The upload protocol is a contract between the API and any future client, and it also decides when the draft video row is created (at "initiate"). S3 multipart upload allows up to 10,000 parts of 5 MiB–5 GiB each (last part may be smaller), so 10GB needs multipart; a single-request PUT is documented as capped at 5 GB on AWS S3 (re-verify at resolve time).

**Options:**

### Option A: Direct-to-storage multipart upload with presigned part URLs
- `POST` initiate: the API creates the draft `videos` row, calls `CreateMultipartUpload`, returns the `uploadId` and presigned `UploadPart` URLs (batch, per-part expiry). The client `PUT`s parts straight to storage and then calls a "complete" endpoint (TD-03) with `{partNumber, etag}`.
- **Pros:** zero upload bytes through the API (the "sem segurar a API" requirement is structural, not a tuning problem); parts can be uploaded in parallel and retried individually; same flow works on S3 in production.
- **Cons:** the client must implement the part loop; the bucket needs CORS with `ExposeHeaders: ETag` (otherwise browsers cannot read part ETags); presigned URLs embed the host, so a **client-reachable storage endpoint** (distinct from the internal Compose hostname) must be configured; total size is only enforceable by the API at initiate (declared size) and at complete (`HeadObject`/`ListParts`).

### Option B: tus resumable protocol (`@tus/server` + `@tus/s3-store`) mounted in the API
- The API exposes a tus endpoint and streams each chunk to S3 multipart through `@tus/s3-store`; clients use any tus client.
- **Pros:** standard resumable protocol with ready clients; the server does the multipart bookkeeping.
- **Cons:** every byte still flows through the API process (long-lived connections, bandwidth and proxy-buffering concerns); no official NestJS module (mount as a raw HTTP handler, bypassing the project's guards/filters pipeline); the S3 store does not support checksum/concatenation extensions; adds a dependency whose Node floor is ≥20.19.

### Option C: Streaming `multipart/form-data` through the API (busboy/multer → S3)
- The client posts the file to the API, which pipes it to S3 as a stream.
- **Pros:** simplest client contract; one endpoint.
- **Cons:** a 10GB request occupies an API connection for the whole transfer; no resumability; proxy/timeouts and request-size limits apply — this is the pattern the phase statement says to avoid.

**Recommendation:** Option A — it is the only option where the API stays out of the data path, matches the "S3-compatible, replace MinIO with S3 in production" direction, and gives per-part retry. Part size policy (e.g. 64 MiB → ≈160 parts for 10GB, always ≤10,000 parts) and the 10GB declared-size cap are limits to fix in the plan; abandoned drafts/incomplete multiparts are handled by a storage lifecycle rule or a scheduled abort, to be scoped in the plan.

**Decision:** A (Direct-to-storage multipart upload with presigned part URLs)

---

## TD-03: Post-Upload Trigger (how processing starts)

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Something must tell the system "the file is fully in storage" and enqueue the job. This is a cross-component contract (API ↔ storage ↔ queue ↔ DB) and it defines the `draft → processing` transition. Depends on TD-01 (queue) and TD-02 (multipart upload).

**Options:**

### Option A: Explicit "complete" API call enqueues the job
- Client calls `POST /videos/:id/upload/complete` with the part list. The API runs `CompleteMultipartUpload`, verifies size/existence, sets `status = processing`, then enqueues the job with `jobId = videoId`.
- **Pros:** works identically on MinIO-compatible servers and AWS S3; deterministic and testable end to end with real infra; ownership checks and validation happen in the API.
- **Cons:** depends on the client calling complete (an abandoned client leaves a draft — see TD-07); status update and enqueue are two writes (idempotent job id + a reconcile rule for `processing` rows without a job mitigates it).

### Option B: Storage bucket notification drives the queue
- The storage server emits `s3:ObjectCreated:CompleteMultipartUpload` to a target (webhook/AMQP/Redis) which the API or a consumer turns into a job.
- **Pros:** no client cooperation for the processing trigger; enqueue is decoupled from the API request.
- **Cons:** notification targets and configuration are server-specific (MinIO ≠ AWS SNS/SQS/EventBridge), so local and production paths diverge; notifications are asynchronous and need their own idempotency; harder to test deterministically.

### Option C: API polls storage for finished uploads
- A scheduled task checks `draft` videos with open multipart uploads and completes/enqueues those that look done.
- **Pros:** no client call needed.
- **Cons:** the API cannot know when a client is "done" (parts still in flight); polling cost and latency; guesses at completion semantics.

**Recommendation:** Option A — it is portable across S3 implementations and keeps the state machine owned by the API, which is easiest to verify with real infra; the dual-write window is closed with an idempotent job id.

**Decision:** A (Explicit "complete" API call enqueues the job)

---

## TD-04: Video Worker Runtime and FFmpeg Integration

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The worker is a separate process/container that consumes jobs, runs `ffprobe` (duration and metadata) and `ffmpeg` (one-frame thumbnail), writes the thumbnail to storage and updates the DB (arch diagram: worker → storage and DB). It also decides how the worker reads a file that can be 10GB. Depends on TD-01.

**Options:**

### Option A: NestJS standalone worker in the same codebase, FFmpeg via `child_process.spawn`
- A second entrypoint (`NestFactory.createApplicationContext`, no HTTP) hosts the queue processor and reuses entities, config and repositories; a `video-worker` Compose service uses the same image with `ffmpeg` installed and a different command. `ffprobe -print_format json` and `ffmpeg -ss <t> -frames:v 1` are invoked directly.
- **Pros:** reuses TypeORM entities/config/Joi validation and the project's layering rules; no extra wrapper dependency; command lines are explicit and testable; same toolchain and test setup as the API.
- **Cons:** the image must install FFmpeg; the worker needs DB and storage credentials; two entrypoints to keep in sync.

### Option B: Same worker, using a Node FFmpeg wrapper library
- Same hosting as Option A, but FFmpeg is driven through a wrapper API.
- **Pros:** fluent API for building commands.
- **Cons:** `fluent-ffmpeg`, the usual choice, is marked deprecated on npm and has had no recent releases; newer wrappers are young and small — an extra moving part over a CLI that is already stable.

### Option C: Separate worker project in another runtime (e.g. Python/Go)
- Independent service with its own queue client and DB driver.
- **Pros:** runtime isolation; free choice of media tooling.
- **Cons:** duplicates entities, config and schema knowledge; breaks "somando uma fase" continuity with project patterns; second toolchain to test and lint.

**Recommendation:** Option A, with two operating rules to be fixed in the plan: (1) the worker reads the source through a short-lived presigned URL (FFmpeg/ffprobe use HTTP range reads), instead of downloading 10GB to local disk — to be validated against the chosen storage server; (2) the thumbnail is a single JPEG frame at ~10% of the duration (fallback to a fixed offset for very short/unknown durations).

**Decision:** A (NestJS standalone worker + `child_process.spawn` FFmpeg/ffprobe)

---

## TD-05: Unique Public Video Identifier (URL)

**Scope:** Backend

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a URL-safe identifier that never collides and can exist at draft time (the title is not defined at upload start). The identifier appears in public routes consumed by later phases, so it must not need to change if the title is edited. Phase 02 already uses "random value + unique constraint + retry on `23505`" for nicknames (Phase 02 TD-10).

**Options:**

### Option A: Random short ID (e.g. 11 chars, base62) in a unique column
- Generated server-side with a CSPRNG (nanoid-style) and stored in a `UNIQUE` column; on a unique violation the insert is retried with a new value.
- **Pros:** short, opaque, non-enumerable, stable across title edits; reuses the collision-retry pattern already used for nicknames.
- **Cons:** a new dependency (or a small in-house generator); the retry path must be tested.

### Option B: UUID v4 as the public identifier
- The row's primary key is exposed in the URL.
- **Pros:** no generator, no collision handling in practice, already used across the schema.
- **Cons:** 36-character URLs; exposes the internal key.

### Option C: Slug derived from the title plus a suffix
- Slugify the title and append a counter/random suffix when taken.
- **Pros:** readable URLs.
- **Cons:** there is no title at draft time and titles are edited in Phase 04, which would change or break URLs; collision handling is more complex.

**Recommendation:** Option A — short opaque ID with a unique constraint and collision retry: stable across title edits, non-enumerable, and consistent with the retry pattern already adopted for nicknames. The internal UUID stays the primary key and the storage-key base (TD-08).

**Decision:** A (Random short ID in a unique column, retry on collision)

---

## TD-06: Media Delivery — Streaming and Download

**Scope:** Backend

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Players need HTTP range requests (`206 Partial Content`) to start playback and seek without downloading the whole file; downloads need `Content-Disposition: attachment`. The architecture diagram shows the frontend streaming from object storage. The API will later have to gate unlisted/anonymous access (Phases 04–05), so authorization must be possible before bytes are served. Depends on TD-08.

**Options:**

### Option A: API endpoint redirects to a short-lived presigned GET URL
- `GET /videos/:publicId/stream` (and `/download`) checks the video is `ready` and answers with a redirect to a presigned URL; storage serves ranges itself. Download sets `ResponseContentDisposition=attachment` on the presigned request.
- **Pros:** API stays out of the data path (consistent with the diagram and TD-02); the storage server's native `Range` handling serves `206`; authorization decision stays in the API.
- **Cons:** needs a client-reachable storage endpoint in the signed host (same concern as TD-02); URLs expire, so long sessions re-request through the API; behavior depends on the player following redirects with `Range`.

### Option B: API proxies bytes with range support
- The API reads the object with a `Range` header and pipes the stream, replying `206` with `Content-Range`/`Accept-Ranges`.
- **Pros:** one stable URL; no storage endpoint exposed to clients; full control for later access rules and view counting.
- **Cons:** all playback and download bandwidth goes through the API process; the API must implement range parsing and back-pressure correctly.

### Option C: Public-read bucket (or CDN) addressed directly
- Objects are readable by key without signing.
- **Pros:** simplest delivery; trivially cacheable.
- **Cons:** no authorization point, which conflicts with unlisted/private videos in later phases; the identifier would have to be the only secret.

**Recommendation:** Option A — keeps the API out of the data path and matches the diagram, while retaining an authorization checkpoint. Option B is the fallback if redirect-following proves unreliable for the player or for end-to-end tests.

**Decision:** A (Redirect to a short-lived presigned GET URL)

---

## TD-07: Video Status Lifecycle and Failure Handling

**Scope:** Backend

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The video moves `draft → processing → ready | error` and the state must be reflected in the DB. A failed job (corrupt file, FFmpeg error, worker crash) needs a defined terminal state and visible reason. Depends on TD-01 (retry mechanics) and TD-03 (transitions).

**Options:**

### Option A: Status enum on `videos` + failure reason column; queue handles retries
- Statuses `draft | processing | ready | error`; the worker sets `ready` on success; the queue retries with exponential backoff, and only after the final attempt the video becomes `error` with `failure_reason`. A manual/administrative re-enqueue for `error` videos is possible.
- **Pros:** one row answers "what is the state"; smallest schema; retry logic stays in the queue.
- **Cons:** no per-attempt history in the DB (only the queue's own records); `failure_reason` is a last-error snapshot.

### Option B: Status enum plus a `video_processing_attempts` table
- Same statuses; every attempt is stored with start/end/error.
- **Pros:** auditable history; debugging without queue access.
- **Cons:** extra table, writes and tests for little phase-level value; duplicates data the queue already holds.

### Option C: No `error` status; leave failed videos in `processing`
- Failures are visible only in the queue.
- **Pros:** fewest states.
- **Cons:** the DB lies about failed videos; users and later phases cannot distinguish "still working" from "failed".

**Recommendation:** Option A — it reflects the required lifecycle in the DB with the minimum schema and keeps retry policy (attempts/backoff) in the queue chosen in TD-01. Attempt and backoff values are plan-level parameters.

**Decision:** A (Status enum + `failure_reason`; queue handles retries)

---

## TD-08: Storage Layout — Buckets and Object Keys

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The DB stores the storage keys of the video file and the thumbnail. The layout fixes bucket policies, key naming, and what stays stable if a public identifier or title changes. It is a contract between API, worker and storage, repeated in env/config, Compose bucket creation and the migration columns.

**Options:**

### Option A: One private bucket with prefixed keys (`videos/{id}/original.<ext>`, `videos/{id}/thumbnail.jpg`)
- A single bucket, keys built from the internal UUID.
- **Pros:** one policy, one bucket to create/configure (CORS, lifecycle); everything for a video lives under one prefix.
- **Cons:** thumbnails cannot be public without opening the bucket; thumbnails need signed URLs.

### Option B: Two buckets — private `videos`, public-read `thumbnails`
- Keys still built from the internal UUID.
- **Pros:** thumbnails are directly cacheable and cheap to list; source videos stay private; policies match each asset type.
- **Cons:** two buckets and two policies to provision and test; thumbnails of unlisted/private videos become guessable only by their UUID key.

**Recommendation:** Option A — single bucket and keys based on the internal UUID (never the public ID or title, so renaming never moves objects). Choose Option B only if thumbnails must be served unsigned in listings; that need belongs to later phases and can be added by a new bucket without moving videos.

**Decision:** A (One private bucket, UUID-based prefixed keys)

---

## TD-09: S3 Client Library and Local Storage Server

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The project fixes object storage as S3-compatible and the phase statement says to run MinIO locally and S3 in production. **Risk found while researching:** MinIO's community edition entered maintenance mode (Dec 2025) and its repository was later archived; official Docker Hub/Quay images were reported withdrawn, and in this environment `minio/minio:latest` and `quay.io/minio/minio:latest` did not resolve (pinned tags guessed during the check also failed, so this is not conclusive for every tag). Images for RustFS, SeaweedFS, Garage and a Chainguard MinIO build did resolve. Two things are decided here: which SDK talks S3, and which server runs in Compose.

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) + a maintained S3-compatible server
- The API/worker use the official SDK against any S3 endpoint (configurable endpoint, path-style addressing); Compose runs a maintained S3-compatible server (e.g. RustFS, SeaweedFS, Garage) or a pinned MinIO build if one is obtainable.
- **Pros:** the SDK targets real S3, so production needs only configuration; presigning and multipart are first-class; independent of any one server.
- **Cons:** the local server's S3 compatibility (multipart, presigned `Range`, CORS) must be verified for each candidate; deviates from the "MinIO" wording of the phase statement.

### Option B: MinIO JS SDK (`minio`) + MinIO server
- Use MinIO's own client and server.
- **Pros:** matches the phase statement literally; simple API.
- **Cons:** the server is archived and its images may not be obtainable (reproducibility risk for anyone cloning the repository); the client is MinIO-oriented while production targets S3; no upstream security fixes.

### Option C: AWS SDK v3 + MinIO from a community rebuild
- Same SDK as Option A; the server image comes from a third-party rebuild of the archived MinIO source.
- **Pros:** keeps MinIO semantics from the statement while remaining S3-API based.
- **Cons:** relies on a third-party image whose provenance and longevity are outside the project's control; still an unmaintained upstream.

**Recommendation:** Option A — pin the client to the real S3 API through AWS SDK v3 so storage is replaceable by configuration, and select the local server by verifying multipart, presigned range reads and CORS against a short compatibility check during `plan-resolve`. Because the statement names MinIO, **confirm explicitly** whether a substitute server is acceptable.

**Decision:** A (AWS SDK v3 + RustFS as the local S3-compatible server)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Message Queue Technology | A (BullMQ on Redis) | **A (BullMQ on Redis)** |
| TD-02 | Backend | Large-File Upload Strategy (up to 10GB) | A (Direct multipart with presigned part URLs) | **A (Direct-to-storage multipart upload with presigned part URLs)** |
| TD-03 | Backend | Post-Upload Trigger | A (Explicit "complete" call enqueues the job) | **A (Explicit "complete" API call enqueues the job)** |
| TD-04 | Backend | Video Worker Runtime and FFmpeg Integration | A (NestJS standalone worker + `spawn` FFmpeg/ffprobe) | **A (NestJS standalone worker + `child_process.spawn` FFmpeg/ffprobe)** |
| TD-05 | Backend | Unique Public Video Identifier (URL) | A (Random short ID, unique column + retry) | **A (Random short ID in a unique column, retry on collision)** |
| TD-06 | Backend | Media Delivery — Streaming and Download | A (Redirect to presigned GET) | **A (Redirect to a short-lived presigned GET URL)** |
| TD-07 | Backend | Video Status Lifecycle and Failure Handling | A (Status enum + failure reason; queue retries) | **A (Status enum + `failure_reason`; queue handles retries)** |
| TD-08 | Backend | Storage Layout — Buckets and Object Keys | A (One private bucket, UUID-based prefixed keys) | **A (One private bucket, UUID-based prefixed keys)** |
| TD-09 | Backend | S3 Client Library and Local Storage Server | A (AWS SDK v3 + maintained S3-compatible server) | **A (AWS SDK v3 + RustFS as the local S3-compatible server)** |

## Dependencies Between Decisions

- TD-03 depends on TD-01 and TD-02; TD-04 depends on TD-01; TD-06 depends on TD-08; TD-07 depends on TD-01 and TD-03.
- TD-02 and TD-06 both require a **client-reachable storage endpoint** distinct from the internal Compose hostname; TD-09 owns that configuration.

## Items to Verify in `plan-resolve`

- Library versions and APIs (`bullmq`, `@nestjs/bullmq`, `@aws-sdk/*`) against the installed manifest — the project's `context7` lookup was **not available in this session** (not configured in `.mcp.json`), so the option analysis above comes from primary documentation found by web search and must be re-confirmed there.
- Whether a single S3 PUT is capped at 5 GB on AWS S3 (not directly confirmed by the search used here).
- That the chosen local S3 server supports multipart, presigned range reads and CORS `ExposeHeaders: ETag`.
