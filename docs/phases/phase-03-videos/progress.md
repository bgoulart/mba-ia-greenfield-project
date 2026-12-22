# phase-03-videos — Progress

**Status:** completed
**SIs:** 18/18 completed

### SI-03.1 — Infra: dependências e configuração de storage/fila
- **Status:** completed
- **Tests:** 12 passing
- **Observations:**
  - Pinned `bullmq` 5.x and `@nestjs/bullmq` 11.x: the latest majors (bullmq 6, @nestjs/bullmq 12) have breaking changes or target Nest 12.
  - `.env.example` sets `STORAGE_PUBLIC_ENDPOINT=http://rustfs:9000` (works inside Compose); clients outside Docker need the host-reachable address.
  - `STORAGE_CORS_ORIGINS` defaults to `*` (development); restrict it outside development.
  - The local `.env` (not versioned) received the new variables.
  - context7 is unavailable in this session; versions were checked against the npm registry and docs.bullmq.io.

### SI-03.2 — Infra: serviços do Compose (RustFS, Redis, video-worker) e FFmpeg
- **Status:** completed
- **Tests:** no tests (infra); acceptance criteria verified manually
- **Observations:**
  - `video-worker` has no `command` yet (runs the image default, idle): the worker entrypoint only exists in SI-03.15, which must set the command in `compose.yaml`.
  - `rustfs` pinned to `1.1.0` (same image id as `latest`, the one verified in TD-09).
  - Redis port is not published to the host; it is only reachable inside the Compose network.
  - Bucket creation, CORS and lifecycle are applied in SI-03.4.

### SI-03.3 — Entidade Video e migration CreateVideos
- **Status:** completed
- **Tests:** 8 passing (full suite: 158 unit/integration, 52 e2e; tsc and lint clean)
- **Observations:**
  - `Channel.videos` requires `Video` in every hand-written entity list; updated the existing specs and `cleanAllTables`.
  - Fixed `migrations.integration-spec.ts` so it can run repeatedly: drops leftover enum types and drops tables in a single statement (parallel drops deadlocked).
  - Added `src/common/database/numeric.transformer.ts` so `bigint`/`numeric` columns are read as numbers.
  - Migration generated against a temporary database, independent of the dev database state.

### SI-03.4 — StorageModule: cliente S3, multipart e URLs pré-assinadas
- **Status:** completed
- **Tests:** 11 passing (tsc and lint of `src/storage` clean)
- **Observations:**
  - Two S3 clients: internal endpoint for server operations, public endpoint only to sign client URLs.
  - `presignSourceUrl` expires in 1h (not the 5 min of client GET URLs): FFmpeg may open several range requests on a large file.
  - `StorageModule` is not imported by the app yet; `VideosModule` imports it in SI-03.6. From then on, booting the app (and e2e) requires RustFS.
  - Integration tests use a separate `storage-integration` bucket, which stays in the local RustFS volume.

### SI-03.5 — Gerador de identificador público curto
- **Status:** completed
- **Tests:** 3 passing
- **Observations:**
  - Used `crypto.randomInt` (secure and unbiased) instead of rejection sampling over raw bytes.

### SI-03.6 — VideosService: iniciar upload (rascunho + multipart)
- **Status:** completed
- **Tests:** 47 passing in `src/videos` + `src/channels` (full suite: 186 unit/integration, 52 e2e; tsc and lint clean)
- **Observations:**
  - Added `ChannelsService.findByUserId` (with integration test) so `VideosService` does not query the channel entity itself.
  - Part size comes from `storageConfig` (SI-03.1) instead of being duplicated in `videos.constants.ts`.
  - `InitiateUploadDto` has no `@Max` on `sizeBytes`: the service answers `VIDEO_TOO_LARGE` (413) instead of a generic 400.
  - The app now imports `StorageModule`: booting it requires RustFS.

### SI-03.7 — Fila de processamento: produtor e conclusão do upload
- **Status:** completed
- **Tests:** 33 passing in `src/videos` (full suite: 198 unit/integration, 52 e2e; tsc and lint clean)
- **Observations:**
  - `completeUpload` is retryable: if enqueueing fails the video returns to `draft`, and an already assembled upload (`NoSuchUpload` + existing object) is accepted.
  - On a size mismatch the assembled object stays in the bucket (the lifecycle rule only covers incomplete uploads) and that draft cannot be completed again. Follow-up: delete the object in that case.
  - The integration test obliterates the `video-processing` queue in the dev Redis. Revisit in SI-03.15, when the worker consumes that queue while tests run.

### SI-03.8 — Regras de acesso e URLs de mídia (público x dono)
- **Status:** completed
- **Tests:** 52 passing in `src/videos` + `OptionalJwtAuthGuard` (tsc and lint clean)
- **Observations:**
  - Download file name is the video title plus an extension derived from the MIME type.
  - The global `ThrottlerGuard` (10 requests/min) will apply to the video endpoints; review it in SI-03.9 to SI-03.12.

### SI-03.9 — Endpoint POST /videos
- **Status:** completed
- **Tests:** 5 e2e + 49 in `src/videos` passing (tsc and lint clean)
- **Observations:**
  - `VideosModule` imports `AuthModule`; module-level tests now load app, auth and mail configs.
  - Shared e2e setup in `test/videos-helpers.ts`.

### SI-03.10 — Endpoint POST /videos/:id/complete
- **Status:** completed
- **Tests:** 5 e2e passing (tsc and lint clean)
- **Observations:** none

### SI-03.11 — Endpoint GET /videos/:publicId
- **Status:** completed
- **Tests:** 4 e2e + 52 in `src/videos` passing (tsc and lint clean)
- **Observations:**
  - Split access into `findVisibleByPublicId` (details: owner sees any status) and `findByPublicIdForViewer` (media: ready only): SI-03.8 applied 409 to the owner everywhere, contradicting the matrix for details.
  - Public reads allow 300 requests/min instead of the global 10.

### SI-03.12 — Endpoints de stream, download e thumbnail
- **Status:** completed
- **Tests:** 5 e2e passing (19 video e2e in total; tsc and lint clean)
- **Observations:** none

### SI-03.13 — Adaptador FFmpeg/ffprobe
- **Status:** completed
- **Tests:** 26 passing in `src/worker` + env validation (tsc and lint clean)
- **Observations:**
  - Uploads are untrusted: FFmpeg runs with protocol and demuxer whitelists, and the signed URL is stripped from error messages.
  - Added `src/config/ffmpeg.config.ts` and `FFMPEG_TIMEOUT_MS` (default 120 s).

### SI-03.14 — Processador do job de vídeo (ciclo de status)
- **Status:** completed
- **Tests:** 22 passing in `src/worker` (tsc and lint clean)
- **Observations:**
  - `ffprobe` echoes the signed URL in `format.filename`; it is removed before persisting `metadata`.
  - Only FFmpeg errors reach `failure_reason`; other failures get a generic message.

### SI-03.15 — Bootstrap do worker standalone
- **Status:** completed
- **Tests:** 87 passing in `src/worker`, `src/videos` and env validation; 19 video e2e (tsc and lint clean)
- **Observations:**
  - Compose runs the worker from source with ts-node (a build would clash with the API over `dist/`); `start:worker` still runs `dist/worker/main`.
  - New `QUEUE_PREFIX`: tests use `bull-test` so the running worker does not consume their jobs. This also covers the SI-03.7 note about obliterating the dev queue.
  - Clean stop verified (exit 0); resuming a job interrupted mid-processing was not exercised.

### SI-03.16 — Documentação OpenAPI do módulo videos
- **Status:** completed
- **Tests:** 67 passing in openapi export and `src/videos`; 19 video e2e (tsc and lint clean)
- **Observations:**
  - Pre-existing gap: `openapi:export` runs without the Swagger CLI plugin, so request DTO schemas are empty in `openapi.json` (auth and videos). Follow-up task.

### SI-03.17 — Teste de fluxo completo com infra real
- **Status:** completed
- **Tests:** 2 pipeline e2e passing with the real worker; full e2e 73/73 twice
- **Observations:**
  - `test/jest-e2e.json` now sets `maxWorkers: 1`: the suites share the database and `npm run test:e2e` failed when run in parallel.
  - The pipeline suite requires the `video-worker` container to be running.
  - Real lifecycle expiration and a 10 GiB file are not exercised.

### SI-03.18 — Documentação do módulo e CLAUDE.md
- **Status:** completed
- **Tests:** no tests (documentation); documented commands executed
- **Observations:** none

### Closing review (acceptance criteria)

- SI-03.5: the collision sample now has 100,000 ids, as the criterion asks.
- SI-03.15: verified by hand — the worker was stopped (exit 0) with 33 videos still `processing`; after restarting, all 40 reached `ready`.
- 10 GiB upload: not exercised, by the owner's decision. Covered by the design (direct multipart to storage) and by the part-count test (160 parts).
- Added `library-refs.md` (without Context7, which was unavailable).

