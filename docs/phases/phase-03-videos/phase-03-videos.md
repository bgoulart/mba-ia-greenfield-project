---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-21T17:42:55-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T17:42:22-03:00"
  docs/project-plan.md: "2026-12-21T15:31:27-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-21T15:31:27-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-21T15:31:27-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-21T15:31:27-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-21T15:31:27-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-21T15:31:27-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o backend de upload e processamento de vídeos do StreamTube: upload de até 10GB direto ao storage S3-compatível sem passar pela API, pré-cadastro do vídeo como rascunho, processamento automático em segundo plano (duração, metadados e thumbnail via FFmpeg), identificador público único por vídeo e entrega por streaming e download, com o ciclo de vida `draft → processing → ready/error` refletido no banco.

---

## Step Implementations

### SI-03.1 — Infra: dependências e configuração de storage/fila

**Description:** Instala as bibliotecas de fila e de S3 e cria as configs tipadas e validadas (`storage`, `queue`) que os demais SIs consomem; é a base de configuração da fase.

**Technical actions:**

1. Instalar `bullmq`, `@nestjs/bullmq`, `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` em `nestjs-project/` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-09`) e fixar as versões instaladas no `package.json`
2. Criar `src/config/storage.config.ts` com `registerAs('storage', ...)`: endpoint, endpoint público (para as URLs pré-assinadas), região, bucket, chaves, `forcePathStyle`, tamanho de parte (64 MiB), expiração das URLs de parte (12h) e de GET (5 min), CORS e dias do lifecycle (2) (per `phase-03-videos/TD-09`, `phase-03-videos/TD-10`)
3. Criar `src/config/queue.config.ts` com `registerAs('queue', ...)`: `REDIS_HOST`, `REDIS_PORT`, tentativas (3) e backoff inicial (5000 ms) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-07`)
4. Registrar as novas variáveis no `src/config/env.validation.ts` (Joi, com o nome do serviço Compose como host, nunca `localhost`) e em `.env.example`
5. Carregar `storageConfig` e `queueConfig` no `ConfigModule.forRoot` do `AppModule`, seguindo o padrão `ConfigType` + `@Inject(xxxConfig.KEY)` herdado

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` (novas variáveis) | Integration: variável obrigatória ausente falha, defaults aplicados | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- A aplicação falha na inicialização com mensagem de validação quando uma variável obrigatória de storage ou de fila está ausente
- Sem as variáveis opcionais, `storageConfig` expõe parte de 64 MiB, URL de parte de 12h, URL de GET de 5 min e lifecycle de 2 dias
- `.env.example` lista todas as variáveis novas usando nomes de serviço do Compose como host

---

### SI-03.2 — Infra: serviços do Compose (RustFS, Redis, video-worker) e FFmpeg

**Description:** Adiciona ao Compose o storage S3-compatível, a fila e o worker, e instala FFmpeg/ffprobe na imagem, atendendo à exigência de storage, fila e worker reais.

**Technical actions:**

1. Adicionar o serviço `rustfs` ao `compose.yaml` (imagem `rustfs/rustfs`, volume de dados, healthcheck, portas da API S3) e a conta de acesso via variáveis de ambiente (per `phase-03-videos/TD-09`)
2. Adicionar o serviço `redis` com healthcheck e volume (per `phase-03-videos/TD-01`)
3. Adicionar o serviço `video-worker` reutilizando a imagem do `nestjs-api`, com `depends_on` condicionado ao healthcheck de `db`, `redis` e `rustfs`, e comando que sobe o entrypoint do worker (per `phase-03-videos/TD-04`)
4. Instalar `ffmpeg` (que inclui `ffprobe`) no Dockerfile do `nestjs-project/` e exportar os caminhos dos binários por variáveis (`FFMPEG_PATH`, `FFPROBE_PATH`)
5. Expor para `nestjs-api` e `video-worker` as variáveis de storage e Redis do SI-03.1 usando os nomes de serviço `rustfs` e `redis` como host

**Tests:**

_(empty — Infra)_

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `docker compose ps` mostra `db`, `redis`, `rustfs`, `nestjs-api` e `video-worker` em `running`, com `redis` e `rustfs` saudáveis
- Dentro do container `nestjs-api`, `ffmpeg -version` e `ffprobe -version` terminam com código 0
- Dentro do container `nestjs-api`, uma requisição HTTP ao endpoint S3 em `http://rustfs:<porta>` responde (sem usar `localhost`)

---

### SI-03.3 — Entidade Video e migration CreateVideos

**Description:** Cria a entidade `Video` e a migration `CreateVideos` com o enum de status, a tabela, a FK para `channels` e os índices definidos no Data Model.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` com os campos do Data Model: `public_id` único, `status` enum `video_status` (default `draft`), colunas tipadas de metadados, `metadata` jsonb e relação `ManyToOne` com `Channel` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-07`)
2. Adicionar `OneToMany` `videos` em `src/channels/entities/channel.entity.ts`
3. Gerar `src/database/migrations/<timestamp>-CreateVideos.ts` com enum `video_status`, tabela `videos`, FK `channel_id`, índice único em `public_id` e índices em `channel_id` e `status`; `down` remove tabela e enum
4. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e registrá-lo no `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: constraints (`public_id` único, FK de canal, `status` default `draft`, `metadata` jsonb) | `src/videos/entities/video.entity.integration-spec.ts` |
| `CreateVideos` | Integration: `up` e `down` da migration sem resíduo de enum | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: teste de compilação do módulo | `src/videos/videos.module.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Inserir dois vídeos com o mesmo `public_id` — a segunda inserção viola a restrição de unicidade
- Inserir um vídeo sem informar `status` — a linha persiste com `status = 'draft'`
- Inserir um vídeo com `channel_id` inexistente — a inserção viola a FK
- Executar a migration `CreateVideos` e depois revertê-la — a tabela `videos` e o enum `video_status` deixam de existir

---

### SI-03.4 — StorageModule: cliente S3, multipart e URLs pré-assinadas

**Description:** Encapsula o acesso ao storage S3-compatível (multipart, URLs pré-assinadas, CORS e lifecycle) em um módulo próprio, para que `videos` e o worker não conheçam o SDK.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` e o provider do `S3Client` com `requestChecksumCalculation: 'WHEN_REQUIRED'` e `responseChecksumValidation: 'WHEN_REQUIRED'` (per `phase-03-videos/TD-09`, Revisão de 2026-12-21)
2. Criar `src/storage/storage.service.ts` com `createMultipartUpload`, `presignUploadPart`, `completeMultipartUpload`, `headObject` e `abortMultipartUpload` (per `phase-03-videos/TD-02`)
3. Em `StorageService`, expor `presignGetObject` com opções `inline`/`attachment` (`ResponseContentDisposition`) e expiração curta, e `presignSourceUrl` para o worker (per `phase-03-videos/TD-04`, `phase-03-videos/TD-06`); implementar `putObject` do thumbnail
4. Em `onModuleInit`, garantir o bucket único privado, a regra de CORS com `ExposeHeaders: ETag` e a regra de lifecycle `AbortIncompleteMultipartUpload` de 2 dias, de forma idempotente (per `phase-03-videos/TD-08`, `phase-03-videos/TD-10`)
5. Definir as chaves em um helper `video-keys.ts` (`videos/{id}/source`, `videos/{id}/thumbnail.jpg`), nunca derivadas de `public_id` ou `title` (per `phase-03-videos/TD-08`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: multipart completo com URLs de parte, `Range` → 206, `attachment`, lifecycle aplicado — contra o RustFS real | `src/storage/storage.service.integration-spec.ts` |
| `video-keys` | Unit: formato das chaves | `src/storage/video-keys.spec.ts` |
| `StorageModule` | Unit: teste de compilação do módulo | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1, SI-03.2

**Acceptance criteria:**

- Um upload multipart de partes enviadas por `PUT` nas URLs pré-assinadas e finalizado com os ETags resulta em um objeto cujo `HeadObject` informa o tamanho total enviado
- `GET` na URL pré-assinada com cabeçalho `Range: bytes=0-99` retorna `206` com `Content-Range`
- `GET` na URL pré-assinada de download retorna `Content-Disposition` com `attachment`
- Inicializar o módulo duas vezes seguidas não falha e deixa uma única regra de lifecycle de 2 dias no bucket
- O bucket não responde `200` a `GET` sem assinatura

---

### SI-03.5 — Gerador de identificador público curto

**Description:** Cria o utilitário que gera o ID curto aleatório usado na URL pública do vídeo.

**Technical actions:**

1. Criar `src/videos/public-id.util.ts` com `generatePublicId()`: 11 caracteres base62 de bytes criptograficamente seguros, sem viés de módulo (per `phase-03-videos/TD-05`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generatePublicId` | Unit: tamanho, alfabeto base62, ausência de colisão em amostra grande | `src/videos/public-id.util.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Cada ID gerado tem 11 caracteres, todos pertencentes a `[0-9A-Za-z]`
- Em 100.000 gerações não há IDs repetidos

---

### SI-03.6 — VideosService: iniciar upload (rascunho + multipart)

**Description:** Implementa o pré-cadastro do vídeo como rascunho e a abertura do multipart com as URLs de parte, que é o início do upload sem passar o arquivo pela API.

**Technical actions:**

1. Criar `src/videos/dto/initiate-upload.dto.ts` com `class-validator` (`title`, `mimeType`, `sizeBytes`) e `src/videos/videos.constants.ts` com a lista de MIME aceitos, o teto de 10 GiB e o tamanho de parte (per `phase-03-videos/TD-02`)
2. Criar as exceções de domínio em `src/videos/exceptions/` (`VideoTooLargeException`, `UnsupportedVideoTypeException`, `PublicIdGenerationFailedException`, `StorageUnavailableException`) estendendo `DomainException` com os `errorCode` do Error Catalog
3. Criar `src/videos/videos.service.ts` com `initiateUpload(userId, dto)`: resolve o canal do usuário, valida MIME e tamanho, grava o `Video` em `draft` com `public_id` único (retry em violação de unicidade, até 5 tentativas), abre o multipart com `Content-Type` e salva `upload_id` (per `phase-03-videos/TD-05`)
4. Calcular `ceil(sizeBytes / partSize)` partes e devolver as URLs pré-assinadas de `UploadPart` de 1 a N
5. Em falha do storage após criar a linha, remover o rascunho criado e lançar `StorageUnavailableException`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.initiateUpload` | Unit: validação de MIME/tamanho, retry de colisão de `public_id`, contagem de partes (repo e storage mockados) | `src/videos/videos.service.spec.ts` |
| `VideosService.initiateUpload` | Integration: rascunho persistido com `upload_id` e URLs válidas, contra Postgres e RustFS reais | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.3, SI-03.4, SI-03.5

**Acceptance criteria:**

- `initiateUpload` com `sizeBytes = 10737418240` devolve 160 URLs de parte numeradas de 1 a 160
- `initiateUpload` com `sizeBytes = 10737418241` falha com `VIDEO_TOO_LARGE`
- `initiateUpload` com `mimeType = 'video/avi'` falha com `UNSUPPORTED_VIDEO_TYPE`
- Após `initiateUpload` válido existe uma linha `videos` com `status = 'draft'`, o `title` enviado e `upload_id` preenchido
- Duas chamadas com o mesmo título produzem `public_id` diferentes

---

### SI-03.7 — Fila de processamento: produtor e conclusão do upload

**Description:** Registra a fila `video-processing` e implementa a conclusão do upload, que fecha o multipart, valida o objeto e enfileira o job de forma idempotente.

**Technical actions:**

1. Criar `src/videos/queue/video-queue.constants.ts` (nome da fila `video-processing`, job `video.process`) e registrar `BullModule.forRootAsync` (conexão Redis por `queueConfig`) e `BullModule.registerQueue` em `VideosModule` (per `phase-03-videos/TD-01`)
2. Criar `src/videos/dto/complete-upload.dto.ts` (`parts[].partNumber`, `parts[].etag`) com `class-validator`
3. Implementar `VideosService.completeUpload(userId, id, dto)`: valida dono (`VIDEO_ACCESS_DENIED`) e estado `draft` (`INVALID_UPLOAD_STATE`), chama `completeMultipartUpload`, confere o tamanho com `headObject` (`INCOMPLETE_UPLOAD`) e persiste `size_bytes`, limpa `upload_id` e muda `status` para `processing` (per `phase-03-videos/TD-03`)
4. Enfileirar `video.process` com `jobId = videoId`, `attempts` e backoff exponencial de `queueConfig` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-07`); em falha ao enfileirar, lançar `StorageUnavailableException`
5. Criar `InvalidUploadStateException`, `IncompleteUploadException`, `VideoAccessDeniedException` e `VideoNotFoundException` em `src/videos/exceptions/`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.completeUpload` | Unit: dono, estado, divergência de tamanho (storage e fila mockados) | `src/videos/videos.service.spec.ts` |
| `VideosService.completeUpload` | Integration: status `processing` persistido e job único na fila Redis real, mesmo ao chamar duas vezes | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.1, SI-03.2, SI-03.6

**Acceptance criteria:**

- `completeUpload` de um rascunho com partes válidas deixa o vídeo com `status = 'processing'` e `upload_id` nulo
- Existe exatamente um job `video.process` com `jobId` igual ao `id` do vídeo na fila `video-processing`
- `completeUpload` de um vídeo já em `processing` falha com `INVALID_UPLOAD_STATE`
- `completeUpload` por um usuário que não é dono falha com `VIDEO_ACCESS_DENIED`
- `completeUpload` com tamanho final diferente do declarado falha com `INCOMPLETE_UPLOAD` e o vídeo permanece em `draft`

---

### SI-03.8 — Regras de acesso e URLs de mídia (público x dono)

**Description:** Centraliza a regra de acesso de leitura (público só vê `ready`, dono autenticado recebe 409 fora de `ready`) e a geração das URLs pré-assinadas de stream, download e thumbnail.

**Technical actions:**

1. Criar `src/auth/guards/optional-jwt-auth.guard.ts` que preenche `request.user` quando há token válido e nunca rejeita a requisição, para uso em rotas `@Public()` (per `phase-02-auth/TD-06`)
2. Implementar `VideosService.findByPublicIdForViewer(publicId, viewerUserId?)` aplicando a Authorization Matrix: inexistente ou não `ready` para o público → `VIDEO_NOT_FOUND`; dono em outro status → `VIDEO_NOT_READY` com o status na mensagem
3. Implementar `VideosService.getStreamUrl`, `getDownloadUrl` e `getThumbnailUrl` delegando a `StorageService.presignGetObject` (inline, attachment e thumbnail) (per `phase-03-videos/TD-06`)
4. Mapear o dono comparando `channels.user_id` do canal do vídeo com o `sub` do JWT

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` (regras de acesso) | Unit: tabela de decisão anônimo/autenticado/dono × status | `src/videos/videos.service.spec.ts` |
| `OptionalJwtAuthGuard` | Unit: sem token, token inválido e token válido | `src/auth/guards/optional-jwt-auth.guard.spec.ts` |
| `VideosService` (URLs de mídia) | Integration: URL gerada atende `Range` e `attachment` no RustFS real | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.3, SI-03.4

**Acceptance criteria:**

- Um vídeo `ready` é resolvido para anônimo, para autenticado e para o dono
- Um vídeo em `draft`, `processing` ou `error` consultado por anônimo falha com `VIDEO_NOT_FOUND`
- Um vídeo fora de `ready` consultado pelo dono falha com `VIDEO_NOT_READY` e a mensagem contém o status atual
- Um `publicId` inexistente falha com `VIDEO_NOT_FOUND` para qualquer solicitante
- A URL de download gerada responde com `Content-Disposition` de `attachment`

---

### SI-03.9 — Endpoint POST /videos

**Description:** Expõe o início do upload (pré-cadastro do rascunho e URLs de parte) ao cliente autenticado.

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-initiate-upload.plan.md`
**Authorization:** Authenticated

**Technical actions:**

1. Criar `src/videos/videos.controller.ts` com `@Post()` em `/videos`, `@CurrentUser()` e `ValidationPipe` herdado, respondendo `201` com o corpo do API Contracts
2. Mapear `VideoTooLargeException` (413), `UnsupportedVideoTypeException` (415) e `StorageUnavailableException` (503) pelo `DomainExceptionFilter` existente
3. Registrar `VideosController` em `VideosModule` e importar `StorageModule` e `AuthModule` quando necessário

**Tests:**

_(empty — E2E scenarios live in /plan-test-specs spec)_

**Dependencies:** SI-03.6

**Acceptance criteria:**

- `POST /videos` sem token retorna `401`
- `POST /videos` com `{ title, mimeType: "video/mp4", sizeBytes }` válidos retorna `201` com `id`, `publicId`, `status: "draft"`, `partSize` e a lista `parts`
- `POST /videos` com `title` ausente retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` com `sizeBytes` acima de 10 GiB retorna `413` com `error: "VIDEO_TOO_LARGE"`
- `POST /videos` com `mimeType: "video/avi"` retorna `415` com `error: "UNSUPPORTED_VIDEO_TYPE"`

---

### SI-03.10 — Endpoint POST /videos/:id/complete

**Description:** Expõe a conclusão do upload, que dispara o processamento em segundo plano.

**Route:** POST /videos/:id/complete
**Test Specs:** see `nestjs-project/specs/videos-complete-upload.plan.md`
**Authorization:** Owner

**Technical actions:**

1. Adicionar `@Post(':id/complete')` a `VideosController` com `ParseUUIDPipe`, `@CurrentUser()` e `@HttpCode(202)` chamando `completeUpload` (per `phase-03-videos/TD-03`)
2. Garantir o mapeamento dos erros `VIDEO_NOT_FOUND` (404), `VIDEO_ACCESS_DENIED` (403), `INVALID_UPLOAD_STATE` (409) e `INCOMPLETE_UPLOAD` (422) pelo filtro de domínio

**Tests:**

_(empty — E2E scenarios live in /plan-test-specs spec)_

**Dependencies:** SI-03.7, SI-03.9

**Acceptance criteria:**

- `POST /videos/:id/complete` pelo dono de um rascunho com partes válidas retorna `202` com `status: "processing"`
- `POST /videos/:id/complete` por outro usuário autenticado retorna `403` com `error: "VIDEO_ACCESS_DENIED"`
- `POST /videos/:id/complete` com `id` inexistente retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `POST /videos/:id/complete` repetido sobre o mesmo vídeo retorna `409` com `error: "INVALID_UPLOAD_STATE"`
- `POST /videos/:id/complete` com `parts` vazio retorna `400` com `error: "VALIDATION_ERROR"`

---

### SI-03.11 — Endpoint GET /videos/:publicId

**Description:** Expõe detalhes e status do vídeo, usado para acompanhar `processing → ready/error` e ler os metadados extraídos.

**Route:** GET /videos/:publicId
**Test Specs:** see `nestjs-project/specs/videos-detail.plan.md`
**Authorization:** Anonymous (somente `ready`), Owner (qualquer status)

**Technical actions:**

1. Adicionar `@Public()` + `OptionalJwtAuthGuard` e `@Get(':publicId')` a `VideosController`, retornando o DTO de resposta do API Contracts (sem `upload_id` nem `metadata` bruto)
2. Criar `src/videos/dto/video-response.dto.ts` mapeando a entidade para os campos `camelCase` do contrato

**Tests:**

_(empty — E2E scenarios live in /plan-test-specs spec)_

**Dependencies:** SI-03.8, SI-03.9

**Acceptance criteria:**

- `GET /videos/:publicId` de um vídeo `ready`, sem token, retorna `200` com `durationSeconds`, `width`, `height`, `videoCodec` e `containerFormat` preenchidos
- `GET /videos/:publicId` de um vídeo `processing`, sem token, retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `GET /videos/:publicId` de um vídeo `processing`, pelo dono, retorna `200` com `status: "processing"`
- `GET /videos/:publicId` de um vídeo `error`, pelo dono, retorna `failureReason` preenchido

---

### SI-03.12 — Endpoints de stream, download e thumbnail

**Description:** Expõe a reprodução por streaming, o download e o thumbnail por redirecionamento para URLs pré-assinadas de curta duração.

**Route:** GET /videos/:publicId/{stream,download,thumbnail}
**Test Specs:** see `nestjs-project/specs/videos-media-redirects.plan.md`
**Authorization:** Anonymous (somente `ready`), Owner (`ready`; 409 nos demais)

**Technical actions:**

1. Adicionar `@Public()` + `OptionalJwtAuthGuard` e os handlers `@Get(':publicId/stream')`, `@Get(':publicId/download')` e `@Get(':publicId/thumbnail')` a `VideosController`
2. Responder `302` com `Location` da URL pré-assinada de `VideosService` (inline, attachment e thumbnail) (per `phase-03-videos/TD-06`)

**Tests:**

_(empty — E2E scenarios live in /plan-test-specs spec)_

**Dependencies:** SI-03.8, SI-03.9

**Acceptance criteria:**

- `GET /videos/:publicId/stream` de um vídeo `ready`, sem token, retorna `302` com `Location` apontando para o storage; seguir o redirect com `Range: bytes=0-99` retorna `206`
- `GET /videos/:publicId/download` de um vídeo `ready` retorna `302` e o destino responde com `Content-Disposition` de `attachment`
- `GET /videos/:publicId/thumbnail` de um vídeo `ready` retorna `302` e o destino responde `image/jpeg`
- `GET /videos/:publicId/stream` de um vídeo `processing`, sem token, retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `GET /videos/:publicId/stream` de um vídeo `processing`, pelo dono, retorna `409` com `error: "VIDEO_NOT_READY"`

---

### SI-03.13 — Adaptador FFmpeg/ffprobe

**Description:** Isola a execução de `ffprobe` e do FFmpeg por `child_process.spawn`, lendo a origem por URL pré-assinada, sem baixar o arquivo.

**Technical actions:**

1. Criar `src/worker/ffmpeg.service.ts` com `probe(url)`: `ffprobe -print_format json -show_format -show_streams`, devolvendo duração, largura, altura, codec de vídeo, contêiner e o JSON completo (per `phase-03-videos/TD-04`)
2. Implementar `extractThumbnail(url, durationSeconds)`: um frame JPEG em ~10% da duração, com offset fixo de 1 s quando a duração é desconhecida ou menor que 10 s, devolvendo um `Buffer`
3. Aplicar timeout e captura de `stderr` no `spawn`, convertendo código de saída diferente de 0 em `FfmpegError` com a mensagem do `stderr`
4. Ler `FFMPEG_PATH` e `FFPROBE_PATH` da configuração

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `FfmpegService` | Unit: parsing do JSON do ffprobe, escolha do offset, erro por saída não zero (`spawn` mockado) | `src/worker/ffmpeg.service.spec.ts` |
| `FfmpegService` | Integration: `probe` e thumbnail de um MP4 real (com `moov` no fim) servido por URL pré-assinada do RustFS | `src/worker/ffmpeg.service.integration-spec.ts` |

**Dependencies:** SI-03.1, SI-03.2

**Acceptance criteria:**

- `probe` de um MP4 válido devolve `durationSeconds`, `width`, `height`, `videoCodec` e `containerFormat` não nulos
- `extractThumbnail` de um MP4 válido devolve bytes que começam com a assinatura JPEG (`FF D8`)
- `probe` de um arquivo que não é vídeo rejeita com `FfmpegError`
- Nenhuma das operações grava o vídeo de origem em disco

---

### SI-03.14 — Processador do job de vídeo (ciclo de status)

**Description:** Consome `video.process`, extrai metadados e thumbnail e atualiza o status do vídeo no banco, tratando falhas pelas tentativas da fila.

**Technical actions:**

1. Criar `src/worker/video-processing.processor.ts` com `@Processor('video-processing')` e `process(job)`: busca o vídeo, gera a URL pré-assinada da origem e chama `FfmpegService.probe` e `extractThumbnail` (per `phase-03-videos/TD-04`)
2. Gravar as colunas tipadas e `metadata`, subir `videos/{id}/thumbnail.jpg` por `StorageService` e atualizar `status` para `ready` (per `phase-03-videos/TD-07`)
3. Tornar o processamento idempotente: reprocessar sobrescreve metadados e thumbnail, e job de vídeo já `ready` é ignorado
4. No evento `failed` com tentativas esgotadas, gravar `status = 'error'` e `failure_reason`; falhas intermediárias deixam o status em `processing` e relançam o erro para o retry da fila (per `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProcessor` | Unit: transições `processing → ready` e `→ error`, idempotência (ffmpeg e storage mockados) | `src/worker/video-processing.processor.spec.ts` |
| `VideoProcessingProcessor` | Integration: vídeo real no RustFS processado, linha atualizada no Postgres e thumbnail gravado | `src/worker/video-processing.processor.integration-spec.ts` |

**Dependencies:** SI-03.3, SI-03.4, SI-03.13

**Acceptance criteria:**

- Processar um vídeo `processing` com um MP4 válido deixa `status = 'ready'`, com `duration_seconds`, `width`, `height`, `video_codec` e `container_format` preenchidos e `metadata` com o JSON completo
- Após o processamento existe o objeto `videos/{id}/thumbnail.jpg` no bucket com `Content-Type: image/jpeg`
- Processar um arquivo corrompido, esgotadas as tentativas, deixa `status = 'error'` com `failure_reason` não vazio
- Processar duas vezes o mesmo vídeo `ready` não altera `updated_at` na segunda execução

---

### SI-03.15 — Bootstrap do worker standalone

**Description:** Cria o entrypoint do `video-worker` como aplicação Nest standalone, sem servidor HTTP, que consome a fila.

**Technical actions:**

1. Criar `src/worker/worker.module.ts` importando `ConfigModule`, `TypeOrmModule`, `StorageModule`, `BullModule` (conexão e fila) e provendo `FfmpegService` e `VideoProcessingProcessor` (per `phase-03-videos/TD-04`)
2. Criar `src/worker/main.ts` com `NestFactory.createApplicationContext(WorkerModule)` e `enableShutdownHooks()`
3. Adicionar o script `start:worker` e o entrypoint compilado em `dist/worker/main.js`, usados pelo comando do serviço `video-worker` no Compose
4. Garantir que o `AppModule` (API) não registre o processador, para que apenas o worker consuma a fila

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: teste de compilação do módulo | `src/worker/worker.module.spec.ts` |

**Dependencies:** SI-03.7, SI-03.14

**Acceptance criteria:**

- `docker compose logs video-worker` mostra o worker conectado ao Redis e escutando a fila `video-processing`, sem abrir porta HTTP
- Um job enfileirado pela API é consumido pelo container `video-worker` e o vídeo muda para `ready`
- Parar o container `video-worker` encerra a aplicação sem perder o job em andamento (retomado após reiniciar)

---

### SI-03.16 — Documentação OpenAPI do módulo videos

**Description:** Documenta os endpoints de vídeos com decoradores explícitos e regenera o `openapi.json`, conforme o padrão herdado.

**Technical actions:**

1. Anotar `VideosController` e os DTOs com `@ApiTags`, `@ApiOperation`, `@ApiResponse` por status, `@ApiBody`, `@ApiParam` e o envelope de erro `{ statusCode, error, message }` (per `openapi-docs-nestjs/TD-01`)
2. Marcar a segurança Bearer em `POST /videos` e `POST /videos/:id/complete`, e a resposta `302` com `Location` nos endpoints de mídia
3. Regenerar o `openapi.json` exportado com o script existente e versioná-lo (per `openapi-docs-nestjs/TD-02`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `openapi.json` exportado | Integration: spec contém as rotas de `videos` com os códigos de resposta do contrato | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.9, SI-03.10, SI-03.11, SI-03.12

**Acceptance criteria:**

- O `openapi.json` exportado contém `POST /videos`, `POST /videos/{id}/complete`, `GET /videos/{publicId}`, `GET /videos/{publicId}/stream`, `GET /videos/{publicId}/download` e `GET /videos/{publicId}/thumbnail`
- Cada rota documenta os códigos de resposta do API Contracts, incluindo `413`, `415`, `409` e `302`

---

### SI-03.17 — Teste de fluxo completo com infra real

**Description:** Prova o ciclo completo — upload multipart direto ao storage, processamento pelo worker real e entrega — contra RustFS, Redis, Postgres e `video-worker` reais.

**Technical actions:**

1. Criar `test/videos-pipeline.e2e-spec.ts` que registra um usuário, autentica, chama `POST /videos`, envia as partes por `PUT` nas URLs pré-assinadas e chama `POST /videos/:id/complete`
2. Aguardar (polling com timeout) o vídeo chegar a `ready` pelo worker do Compose e então validar `GET /videos/:publicId`, `stream`, `download` e `thumbnail`
3. Criar o fixture de vídeo de teste (MP4 pequeno gerado com `ffmpeg` no setup) e um caso com arquivo inválido que termina em `error`
4. Documentar no teste que a expiração real do lifecycle e o arquivo de 10GB não são exercitados (per `phase-03-videos/TD-09`, Revisão)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Pipeline de vídeos | E2E: upload → processamento → streaming/download com infra real | `test/videos-pipeline.e2e-spec.ts` |

**Dependencies:** SI-03.10, SI-03.12, SI-03.15

**Acceptance criteria:**

- Um MP4 enviado em partes direto ao storage e finalizado pela API chega a `status = 'ready'` com metadados e thumbnail
- `GET /videos/:publicId/stream` sem token redireciona para o storage e o destino atende `Range`
- Um arquivo que não é vídeo termina em `status = 'error'` com `failureReason` preenchido
- Nenhuma requisição do teste envia o corpo do vídeo para a API

---

### SI-03.18 — Documentação do módulo e CLAUDE.md

**Description:** Atualiza o `CLAUDE.md` com o módulo `videos`, os novos serviços do Compose e os comandos operacionais, mantendo a documentação consistente com o código.

**Technical actions:**

1. Atualizar o `CLAUDE.md` da raiz (arquitetura: Object Storage = RustFS, fila = BullMQ/Redis, worker) e o `nestjs-project/CLAUDE.md` com uma seção do módulo `videos`: endpoints, ciclo de status, variáveis de ambiente, serviços do Compose e como rodar o worker
2. Documentar os parâmetros fixados (parte de 64 MiB, teto de 10 GiB, lifecycle de 2 dias, tentativas e backoff) e a exigência `requestChecksumCalculation: 'WHEN_REQUIRED'`
3. Registrar as limitações conhecidas: arquivo de 10GB e expiração real do lifecycle não exercitados, e o endpoint do storage alcançável por clientes fora do Docker

**Tests:**

_(empty — Infra)_

**Dependencies:** SI-03.17

**Acceptance criteria:**

- O `CLAUDE.md` descreve os serviços `rustfs`, `redis` e `video-worker` com os mesmos nomes do `compose.yaml`
- A seção de `videos` lista todos os endpoints e os `errorCode` do Error Catalog
- Os comandos documentados executam sem erro dentro dos containers

---

## Technical Specifications

### Data Model

#### Video (tabela `videos`)

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated (base das chaves de storage, per `phase-03-videos/TD-05`, `TD-08`) |
| public_id | varchar(11) | unique, not null — ID curto aleatório base62 usado na URL pública; retry em colisão (per `phase-03-videos/TD-05`) |
| channel_id | uuid | FK → `channels.id`, not null — dono do vídeo |
| title | varchar(255) | not null — enviado pelo cliente no initiate |
| status | enum `video_status` (`draft`, `processing`, `ready`, `error`) | not null, default `draft` (per `phase-03-videos/TD-07`) |
| failure_reason | text | nullable — preenchido quando `status = error` (per `phase-03-videos/TD-07`) |
| mime_type | varchar(100) | not null — um de `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska` |
| size_bytes | bigint | not null — declarado no initiate (≤ 10GB); revalidado com `HeadObject` no complete |
| upload_id | varchar(255) | nullable — `UploadId` do multipart; limpo no complete |
| duration_seconds | numeric(10,3) | nullable — preenchido pelo worker |
| width | integer | nullable — preenchido pelo worker |
| height | integer | nullable — preenchido pelo worker |
| video_codec | varchar(50) | nullable — preenchido pelo worker |
| container_format | varchar(100) | nullable — preenchido pelo worker (`format_name` do ffprobe) |
| metadata | jsonb | nullable — saída completa do `ffprobe` (colunas tipadas + JSONB, AMB-2 resolvida) |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now(), atualizado a cada mudança |

**Chaves de storage (derivadas, não persistidas)** — um único bucket privado (per `phase-03-videos/TD-08`): `videos/{id}/source` (vídeo original) e `videos/{id}/thumbnail.jpg` (thumbnail). Nunca usam `public_id` nem `title`.

**Relations:** `Channel` has many `Video` (one-to-many); `Video` belongs to `Channel` via `channel_id`.
**Indexes:** unique em `public_id`; índice em `channel_id`; índice em `status`.
**Migration:** `CreateVideos` cria o enum `video_status`, a tabela `videos`, os índices e a FK; o `down` remove tabela e enum.

---

### API Contracts

Padrões herdados: envelope de erro `{ statusCode, error, message }` (per `phase-02-auth/TD-07`) e validação com `class-validator` (per `phase-02-auth/TD-06`); JWT global com `@Public()` para rotas abertas. As rotas `stream`, `download` e `thumbnail` são `@Public()` mas aceitam o token opcional para identificar o dono (AMB-1 resolvida).

Parâmetros fixados no plano: tamanho de parte `64 MiB`, teto declarado `10 GiB` (10.737.418.240 bytes → ≤ 160 partes, sempre ≤ 10.000), expiração das URLs de parte configurável (padrão 12h), expiração da URL de GET configurável (padrão 5 min).

#### POST /videos (SI-03.9)

Inicia o upload: cria o rascunho e o multipart no storage, e devolve as URLs pré-assinadas por parte (per `phase-03-videos/TD-02`).

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer {access_token}

**Request body:**
- title: string, required — 1 a 255 caracteres
- mimeType: string, required — um de `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska`
- sizeBytes: integer, required — maior que 0 e no máximo 10737418240

**Response 201:**
- id: string (uuid)
- publicId: string
- status: string — sempre `draft`
- partSize: integer — 67108864
- parts: array de `{ partNumber: integer, url: string }` — URLs pré-assinadas de `UploadPart`, `partNumber` de 1 a N

**Error responses:**
- 400 VALIDATION_ERROR: body inválido
- 401 unauthorized: sem token válido
- 413 VIDEO_TOO_LARGE: `sizeBytes` acima de 10 GiB
- 415 UNSUPPORTED_VIDEO_TYPE: `mimeType` fora da lista
- 503 STORAGE_UNAVAILABLE: falha ao criar o multipart no storage

---

#### POST /videos/:id/complete (SI-03.10)

Fecha o multipart no storage, valida o objeto e enfileira o processamento (per `phase-03-videos/TD-03`).

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer {access_token}

**Request body:**
- parts: array, required, não vazio — cada item `{ partNumber: integer, etag: string }`

**Response 202:**
- id: string (uuid)
- publicId: string
- status: string — `processing`

**Error responses:**
- 400 VALIDATION_ERROR: body inválido
- 401 unauthorized: sem token válido
- 403 VIDEO_ACCESS_DENIED: o vídeo pertence a outro canal
- 404 VIDEO_NOT_FOUND: `id` inexistente
- 409 INVALID_UPLOAD_STATE: o vídeo não está em `draft`
- 422 INCOMPLETE_UPLOAD: partes/ETags não conferem com o storage ou o tamanho final difere do declarado
- 503 STORAGE_UNAVAILABLE: falha ao completar o multipart ou ao enfileirar

---

#### GET /videos/:publicId (SI-03.11)

Detalhes e status do vídeo, usado para acompanhar o processamento.

**Request headers:**
- Authorization: Bearer {access_token} (opcional)

**Response 200:**
- id: string (uuid)
- publicId: string
- title: string
- status: string
- failureReason: string | null
- durationSeconds: number | null
- width: integer | null
- height: integer | null
- videoCodec: string | null
- containerFormat: string | null
- sizeBytes: integer
- createdAt: string (ISO 8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente, ou não `ready` para quem não é o dono

---

#### GET /videos/:publicId/stream (SI-03.12)

Redireciona para uma URL pré-assinada de GET, que atende `Range` direto do storage (per `phase-03-videos/TD-06`).

**Request headers:**
- Authorization: Bearer {access_token} (opcional)

**Response 302:** header `Location` com a URL pré-assinada (disposição inline).

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente, ou não `ready` para o público
- 409 VIDEO_NOT_READY: o dono autenticado consulta um vídeo fora de `ready` (mensagem com o status atual)

---

#### GET /videos/:publicId/download (SI-03.12)

Redireciona para uma URL pré-assinada com `ResponseContentDisposition=attachment`.

**Request headers:**
- Authorization: Bearer {access_token} (opcional)

**Response 302:** header `Location` com a URL pré-assinada de download.

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente, ou não `ready` para o público
- 409 VIDEO_NOT_READY: o dono autenticado consulta um vídeo fora de `ready`

---

#### GET /videos/:publicId/thumbnail (SI-03.12)

Redireciona para uma URL pré-assinada do thumbnail JPEG.

**Request headers:**
- Authorization: Bearer {access_token} (opcional)

**Response 302:** header `Location` com a URL pré-assinada do thumbnail.

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente, ou não `ready` para o público
- 409 VIDEO_NOT_READY: o dono autenticado consulta um vídeo fora de `ready`

---

#### Validation Rules — Videos

- `title`: obrigatório, string, 1 a 255 caracteres
- `mimeType`: obrigatório, restrito à constante de MIME aceitos (rejeição com erro de domínio no initiate)
- `sizeBytes`: obrigatório, inteiro, `1 ≤ sizeBytes ≤ 10737418240`
- `parts[].partNumber`: inteiro ≥ 1; `parts[].etag`: string não vazia

---

### Authorization Matrix

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ | ✓ | ✓ |
| POST /videos/:id/complete | ✗ | ✗ | ✓ |
| GET /videos/:publicId | ✓ (somente `ready`) | ✓ (somente `ready`) | ✓ (qualquer status) |
| GET /videos/:publicId/stream | ✓ (somente `ready`) | ✓ (somente `ready`) | ✓ (`ready`; 409 nos demais) |
| GET /videos/:publicId/download | ✓ (somente `ready`) | ✓ (somente `ready`) | ✓ (`ready`; 409 nos demais) |
| GET /videos/:publicId/thumbnail | ✓ (somente `ready`) | ✓ (somente `ready`) | ✓ (`ready`; 409 nos demais) |

"Owner" é o usuário cujo canal (`channels.user_id`) é o `channel_id` do vídeo. Visibilidade pública/não listada só chega na Fase 04.

---

### Error Catalog

Formato herdado: `{ statusCode, error, message }` (per `phase-02-auth/TD-07`), via `DomainException` e `DomainExceptionFilter`.

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VALIDATION_ERROR | 400 | Body ou parâmetro fora do DTO (filtro existente) |
| VIDEO_ACCESS_DENIED | 403 | Complete de um vídeo de outro canal |
| VIDEO_NOT_FOUND | 404 | `id`/`publicId` inexistente, ou vídeo não `ready` para o público |
| VIDEO_NOT_READY | 409 | Dono autenticado pede stream/download/thumbnail de vídeo fora de `ready` |
| INVALID_UPLOAD_STATE | 409 | Complete de um vídeo que não está em `draft` |
| VIDEO_TOO_LARGE | 413 | `sizeBytes` acima de 10 GiB no initiate |
| UNSUPPORTED_VIDEO_TYPE | 415 | `mimeType` fora da lista aceita |
| INCOMPLETE_UPLOAD | 422 | Partes/ETags não conferem ou tamanho final diferente do declarado |
| PUBLIC_ID_GENERATION_FAILED | 500 | Colisões de `public_id` esgotaram as tentativas |
| STORAGE_UNAVAILABLE | 503 | Falha de comunicação com o storage ou com a fila |

---

### Events/Messages

#### video.process

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideosService` no `POST /videos/:id/complete` (per `phase-03-videos/TD-03`); fila BullMQ `video-processing` sobre Redis (per `phase-03-videos/TD-01`); `jobId = videoId` (idempotente)
**Consumer:** `VideoProcessingWorker` no processo standalone `video-worker` (per `phase-03-videos/TD-04`)
**Trigger:** upload multipart completado com sucesso (`status` passa a `processing`)
**Delivery semantics:** at-least-once, com `attempts: 3` e backoff exponencial de 5s (per `phase-03-videos/TD-07`); o processamento é idempotente (reprocessar sobrescreve metadados e thumbnail)

**Efeitos do consumer:** `ffprobe` e um frame JPEG em ~10% da duração (fallback fixo para durações curtas/desconhecidas) lidos por URL pré-assinada, sem baixar o arquivo (per `phase-03-videos/TD-04`); grava colunas tipadas e `metadata`, sobe `videos/{id}/thumbnail.jpg` e passa o vídeo para `ready`; ao esgotar as tentativas, grava `status = error` e `failure_reason`.

#### Limpeza de uploads abandonados (configuração do storage, sem evento)

Regra de lifecycle do bucket com `AbortIncompleteMultipartUpload` após 2 dias, aplicada na inicialização do storage via `PutBucketLifecycleConfiguration` (per `phase-03-videos/TD-10`). A linha `draft` permanece no banco até a Fase 04. O `S3Client` usa `requestChecksumCalculation: 'WHEN_REQUIRED'` e `responseChecksumValidation: 'WHEN_REQUIRED'` (per `phase-03-videos/TD-09`, Revisão de 2026-12-21).

---

## Dependency Map

SI-03.1 (root)
├── SI-03.2 — depends on SI-03.1 (variáveis e configs antes dos serviços do Compose)
│   ├── SI-03.4 — depends on SI-03.1, SI-03.2 (storage precisa do RustFS e da config)
│   │   ├── SI-03.8 — depends on SI-03.3, SI-03.4 (URLs de mídia usam o storage)
│   │   │   ├── SI-03.11 — depends on SI-03.8, SI-03.9
│   │   │   └── SI-03.12 — depends on SI-03.8, SI-03.9
│   │   └── SI-03.6 — depends on SI-03.3, SI-03.4, SI-03.5 (initiate usa entidade, storage e public id)
│   │       ├── SI-03.7 — depends on SI-03.1, SI-03.2, SI-03.6 (complete usa o rascunho e a fila)
│   │       │   └── SI-03.10 — depends on SI-03.7, SI-03.9
│   │       └── SI-03.9 — depends on SI-03.6
│   └── SI-03.13 — depends on SI-03.1, SI-03.2 (FFmpeg na imagem)
│       └── SI-03.14 — depends on SI-03.3, SI-03.4, SI-03.13
│           └── SI-03.15 — depends on SI-03.7, SI-03.14
SI-03.3 (root, independent)
SI-03.5 (root, independent)
SI-03.16 — depends on SI-03.9, SI-03.10, SI-03.11, SI-03.12 (documenta os endpoints)
SI-03.17 — depends on SI-03.10, SI-03.12, SI-03.15 (fluxo completo com infra real)
└── SI-03.18 — depends on SI-03.17 (documentação final)

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências e configuração de storage/fila
- [ ] SI-03.2 — Infra: serviços do Compose (RustFS, Redis, video-worker) e FFmpeg
- [ ] SI-03.3 — Entidade Video e migration CreateVideos
- [ ] SI-03.4 — StorageModule: cliente S3, multipart e URLs pré-assinadas
- [ ] SI-03.5 — Gerador de identificador público curto
- [ ] SI-03.6 — VideosService: iniciar upload (rascunho + multipart)
- [ ] SI-03.7 — Fila de processamento: produtor e conclusão do upload
- [ ] SI-03.8 — Regras de acesso e URLs de mídia (público x dono)
- [ ] SI-03.9 — Endpoint POST /videos
- [ ] SI-03.10 — Endpoint POST /videos/:id/complete
- [ ] SI-03.11 — Endpoint GET /videos/:publicId
- [ ] SI-03.12 — Endpoints de stream, download e thumbnail
- [ ] SI-03.13 — Adaptador FFmpeg/ffprobe
- [ ] SI-03.14 — Processador do job de vídeo (ciclo de status)
- [ ] SI-03.15 — Bootstrap do worker standalone
- [ ] SI-03.16 — Documentação OpenAPI do módulo videos
- [ ] SI-03.17 — Teste de fluxo completo com infra real
- [ ] SI-03.18 — Documentação do módulo e CLAUDE.md

**Full test suites:**

- [ ] Testes unitários e de integração passam (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] Testes E2E passam (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type-check passa (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passa (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)

