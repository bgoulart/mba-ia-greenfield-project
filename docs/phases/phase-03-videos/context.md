---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-21T15:31:27-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T17:42:22-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-21T15:31:27-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-21T15:31:27-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-21T15:31:27-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-21T15:31:27-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-21T15:31:27-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Não especificado._
**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.
**Affected subprojects:** _Nenhum subprojeto citado explicitamente na fase._ O texto da fase diz apenas "Depende de: Fase 01, Fase 02".
**Deferred subprojects:** _Nenhum._
**Sequencing notes:** Depende de: Fase 01, Fase 02. Introdução: "Upload de arquivos grandes sem travar o sistema, processamento automático do vídeo e geração de URL única."

**Neighbors (for boundary detection only):**

- **Phase 2:** Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha.
- **Phase 4:** Gerenciamento de Vídeos e Canal (depende da Fase 02 e da Fase 03).

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Message Queue Technology | decided | A (BullMQ on Redis) | — |
| phase-03-videos/TD-02 | phase | Backend | Large-File Upload Strategy (up to 10GB) | decided | A (Direct-to-storage multipart upload with presigned part URLs) | — |
| phase-03-videos/TD-03 | phase | Backend | Post-Upload Trigger (how processing starts) | decided | A (Explicit "complete" API call enqueues the job) | — |
| phase-03-videos/TD-04 | phase | Backend | Video Worker Runtime and FFmpeg Integration | decided | A (NestJS standalone worker + `child_process.spawn` FFmpeg/ffprobe) | — |
| phase-03-videos/TD-05 | phase | Backend | Unique Public Video Identifier (URL) | decided | A (Random short ID in a unique column, retry on collision) | — |
| phase-03-videos/TD-06 | phase | Backend | Media Delivery — Streaming and Download | decided | A (Redirect to a short-lived presigned GET URL) | — |
| phase-03-videos/TD-07 | phase | Backend | Video Status Lifecycle and Failure Handling | decided | A (Status enum + `failure_reason`; queue handles retries) | — |
| phase-03-videos/TD-08 | phase | Backend | Storage Layout — Buckets and Object Keys | decided | A (One private bucket, UUID-based prefixed keys) | — |
| phase-03-videos/TD-09 | phase | Backend | S3 Client Library and Local Storage Server | decided | A (AWS SDK v3 + RustFS as the local S3-compatible server) | — |
|     └─ Last revision: 2026-12-21 — Compatibilidade do RustFS verificada (18/18 em teste descartável contra a imagem… | | | | | | |
| phase-03-videos/TD-10 | phase | Backend | Abandoned Upload Cleanup (incomplete multiparts, stale drafts) | decided | A (Bucket lifecycle rule with `AbortIncompleteMultipartUpload`) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-08, phase-03-videos/TD-09 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-04 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, phase-03-videos/TD-10 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-07, phase-03-videos/TD-10 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-04, phase-03-videos/TD-07 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-04 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-05 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-06 |
| Download do vídeo pelo usuário | phase-03-videos/TD-06 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ sobre Redis: é o caminho documentado pelo NestJS para jobs em segundo plano, entrega retries/backoff sem topologia montada à mão e adiciona um serviço de fila visível no Compose, como a fase exige. A Option C é a alternativa enxuta se evitar o Redis pesar mais do que o critério de visibilidade no Compose; a escolha é apertada, então confirme-a conscientemente.
**Libraries:** —

### phase-03-videos/TD-02

**Recommendation:** Multipart direto ao storage com URLs pré-assinadas por parte: é a única opção em que a API fica fora do caminho dos dados, combina com a direção "compatível com S3, trocar o MinIO pelo S3 em produção" e permite retry por parte. A política de tamanho de parte (ex.: 64 MiB → ≈160 partes para 10GB, sempre ≤10.000 partes) e o teto de 10GB de tamanho declarado são limites a fixar no plano; rascunhos abandonados e multiparts incompletos são tratados por uma regra de lifecycle do storage ou por um abort agendado, a ser dimensionado no plano.
**Libraries:** —

### phase-03-videos/TD-03

**Recommendation:** Chamada explícita de "complete" na API: é portável entre implementações de S3 e mantém a máquina de estados sob responsabilidade da API, o que é o mais fácil de verificar com infra real; a janela de dual-write é fechada com um id de job idempotente.
**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** Worker NestJS standalone + `child_process.spawn` FFmpeg/ffprobe, com duas regras operacionais a fixar no plano: (1) o worker lê a origem por uma URL pré-assinada de curta duração (FFmpeg/ffprobe usam leituras HTTP por range), em vez de baixar 10GB para o disco local — a validar contra o servidor de storage escolhido; (2) o thumbnail é um único frame JPEG em ~10% da duração (com um offset fixo como fallback para durações muito curtas ou desconhecidas).
**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** ID curto aleatório em coluna única, com retry em colisão: estável diante de edições de título, não enumerável e consistente com o padrão de retry já adotado para nicknames. O UUID interno continua sendo a chave primária e a base das chaves de storage (TD-08).
**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** Redirect para uma URL pré-assinada de GET de curta duração: mantém a API fora do caminho dos dados e combina com o diagrama, preservando um ponto de autorização. A Option B é o plano B se seguir redirects se mostrar pouco confiável para o player ou para os testes ponta a ponta.
**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** Enum de status + motivo da falha: reflete o ciclo de vida exigido no banco com o mínimo de schema e mantém a política de retry (tentativas/backoff) na fila escolhida no TD-01. Os valores de tentativas e backoff são parâmetros do plano.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** Um bucket privado com chaves baseadas no UUID interno (nunca no ID público nem no título, para que renomear nunca mova objetos). Escolha a Option B apenas se os thumbnails precisarem ser servidos sem assinatura nas listagens; essa necessidade pertence a fases posteriores e pode ser atendida criando um novo bucket sem mover vídeos.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** AWS SDK v3 contra a API S3 real, para que o storage seja substituível por configuração, selecionando o servidor local por uma checagem curta de compatibilidade (multipart, leituras com range em URLs pré-assinadas e CORS) durante o `plan-resolve`. Como o enunciado cita MinIO, **confirme explicitamente** se um servidor substituto é aceitável.
**Libraries:** —

**Revisions:**
- 2026-12-21 — Compatibilidade do RustFS verificada (18/18 em teste descartável contra a imagem `rustfs/rustfs:latest`): multipart com URLs pré-assinadas por parte, CORS com `ExposeHeaders: ETag`, `Range` em GET pré-assinado (206 + `Content-Range`), `ResponseContentDisposition=attachment`, `PutBucketLifecycleConfiguration` aceito e devolvido, e `ffprobe`/thumbnail do FFmpeg lendo direto de URL pré-assinada (MP4 com `moov` no fim). Exigência descoberta: o `S3Client` precisa de `requestChecksumCalculation: 'WHEN_REQUIRED'` (e `responseChecksumValidation: 'WHEN_REQUIRED'`); sem isso a URL de `UploadPart` leva `x-amz-checksum-crc32` e o servidor responde 400 `BadDigest`. Não coberto: arquivo de 10GB, limite de 10.000 partes, expiração real da regra de lifecycle e endpoint de storage alcançável por cliente fora do Docker. Rationale: verificação exigida pela recomendação deste TD e pelo TD-04; a Option A segue válida.

### phase-03-videos/TD-10

**Recommendation:** Regra de lifecycle do bucket: usa o mecanismo nativo do S3 para o que é custo de storage (as partes órfãs), sem código novo, e deixa a linha `draft` para a Fase 04, que é dona da gestão de vídeos; a expiração real precisa ser coberta por teste de integração ou documentada como não exercitada.
**Libraries:** —

## Inherited Decisions Detail

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger

**Revisions:**

- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** Ambos (runtime UI + `openapi.json` exportado) — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Apenas em dev/staging — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.
**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.
**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.
**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.
**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.
**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.
**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.
**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.
**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.
**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.
**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.
**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.
**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.
**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.
**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories, one file per domain in `src/config/`. _(from phase 02)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: tr...` _(from phase 02)_
- Config is injected via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts. _(from phase 02)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 02)_
- Database connection parameters are sourced from a single `databaseConfig` factory, never duplicated between `AppModule` and `data-source.ts`. _(from phase 02)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `autoLoadEntities: true`, `synchronize: false`. _(from phase 02)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma, so the link destination remains a 404 until a later phase. Known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | Umbrella bullet deferred: signup, login and forgot-password ship, but the confirmação and reset-password destination screens are still missing. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integração: constraints, defaults, `select: false` |
| Service com branching + DB | Unit: lógica de branches (repo mockado) + Integração: contrato com o DB |
| Service só com DB (sem branching) | Integração: contrato com o DB |
| Service com lib configurada (JWT, cache) | Unit: lib real com config de teste |
| Service com dependência de efeito colateral (email, storage) | Integração: serviço de captura real (Mailpit) ou adapter local |
| Module com imports configurados | Unit: teste de compilação |
| Controller | Somente E2E — sem testes unitários |
| DTO | E2E: um teste de wiring de validação por endpoint |
| Guard (delega regra de negócio a um service) | E2E + Unit se houver lógica interna complexa |
| Guard (simples, delega ao Passport) | Somente E2E |
| Strategy (Passport) | E2E via guard |
| Pipe (transformação/validação customizada) | Unit |
| Interceptor (transformação de resposta, logging) | Unit e/ou E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |
