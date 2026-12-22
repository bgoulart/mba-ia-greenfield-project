---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-21
scope_description: "Backend de upload e processamento de vídeos: object storage compatível com S3, fila de jobs em segundo plano, estratégia de upload de 10GB, gatilho pós-upload, worker de vídeo (FFmpeg/ffprobe), URL única do vídeo, entrega de streaming/download e ciclo de status do vídeo com tratamento de falhas."
---

# Technical Decisions — Fase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — recebe todas as decisões: novo módulo `videos`, cliente de storage, produtor da fila, um entrypoint de worker separado, a migration de `videos` e os novos serviços do Compose (object storage, broker da fila, worker).
- `next-frontend/` — nenhum TD neste documento. A Fase 03 é exclusivamente de backend: a interface de vídeo está explicitamente fora de escopo, então não há escolha técnica de frontend em aberto. Os contratos de upload e streaming decididos aqui são expostos pela API (OpenAPI) e serão consumidos por uma fase de frontend posterior.

**Restrições herdadas (não são reabertas):** NestJS 11 + TypeORM + PostgreSQL 17 (Fase 01); `@nestjs/config` + Joi + configs namespaced com `registerAs` (Fase 01 TD-01..TD-04); DTOs com class-validator, filtro de exceções de domínio e `ThrottlerGuard` global (Fase 02 TD-06..TD-08); guard JWT global com opt-out via `@Public()` (Fase 02); tudo roda em Docker e os serviços são acessados pelo nome do serviço no Compose, nunca por `localhost`. O object storage é **compatível com S3 por decisão do projeto** (`docs/diagrams/software-arch.mermaid`); o que está em aberto é como ele é usado e qual servidor local o implementa (TD-09).

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** O diagrama de arquitetura deixa a fila como "TBD". A API precisa enfileirar um job de processamento quando o upload termina, e um processo worker separado precisa consumi-lo com retries e um estado terminal de falha (TD-07). Esta é a principal decisão de stack da fase e define a topologia do Compose (um novo serviço ou nenhum).

**Options:**

### Option A: BullMQ sobre Redis (`@nestjs/bullmq`)
- Fila baseada em Redis com integração de primeira classe ao NestJS: `@nestjs/bullmq` fornece a injeção da fila para os produtores e a classe `@Processor` para os consumidores. `attempts` e `backoff` por job (fixo ou exponencial) já vêm prontos; jobs que falham continuam inspecionáveis.
- **Pros:** documentado no guia oficial "Queues" do NestJS; retries/backoff/delays/concorrência nativos; o broker é um serviço separado e visível no Compose; ferramentas maduras (Bull Board) para inspeção.
- **Cons:** adiciona o Redis como infraestrutura nova; o enfileiramento não compartilha transação com a atualização de status no banco (janela de dual-write — mitigada com `jobId = videoId` idempotente e uma regra de reconciliação, ver TD-03); `lockDuration` e as configurações de stalled job precisam de ajuste para jobs longos.

### Option B: RabbitMQ (transporte RMQ de `@nestjs/microservices` + `amqplib`)
- Broker AMQP 0-9-1 com filas duráveis; os consumidores fazem ack/nack das mensagens; retry e dead-lettering são configurados com dead-letter exchanges e filas com TTL.
- **Pros:** broker de mensagens de verdade, com roteamento e semântica de DLX; serviço separado no Compose; durabilidade no nível do protocolo.
- **Cons:** retry com backoff não é uma opção única — exige uma topologia DLX/TTL montada à mão; o transporte RMQ do NestJS é orientado a RPC/eventos de microsserviços, não a semântica de jobs (tentativas, progresso); mais pesado do que o problema exige.

### Option C: pg-boss (fila de jobs no PostgreSQL, `SKIP LOCKED`)
- Tabelas de fila dentro do PostgreSQL existente; os workers buscam jobs com `SKIP LOCKED`; suporta retries com backoff exponencial e dead-letter queues.
- **Pros:** zero infraestrutura nova; o enfileiramento pode rodar na mesma transação do banco que muda o status (sem dual write); um container a menos.
- **Cons:** não há módulo NestJS de primeira parte; a fila é "só Postgres", então não existe um serviço de fila separado no Compose — encaixa pior no critério de aceite de que fila, worker e storage são serviços reais na stack do Compose; o tráfego da fila divide o banco principal.

**Recommendation:** Option A — BullMQ sobre Redis: é o caminho documentado pelo NestJS para jobs em segundo plano, entrega retries/backoff sem topologia montada à mão e adiciona um serviço de fila visível no Compose, como a fase exige. A Option C é a alternativa enxuta se evitar o Redis pesar mais do que o critério de visibilidade no Compose; a escolha é apertada, então confirme-a conscientemente.

**Decision:** A (BullMQ on Redis)

---

## TD-02: Large-File Upload Strategy (up to 10GB)

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** O arquivo não pode ficar retido na API durante a transferência. O protocolo de upload é um contrato entre a API e qualquer cliente futuro, e também define quando a linha do vídeo em rascunho é criada (no "initiate"). O multipart upload do S3 permite até 10.000 partes de 5 MiB a 5 GiB cada (a última pode ser menor), então 10GB exige multipart; um PUT de requisição única é documentado como limitado a 5 GB no AWS S3 (reconfirmar na hora do resolve).

**Options:**

### Option A: Multipart direto ao storage com URLs pré-assinadas por parte
- No `POST` de initiate, a API cria a linha `videos` em rascunho, chama `CreateMultipartUpload` e devolve o `uploadId` e as URLs pré-assinadas de `UploadPart` (em lote, com expiração por parte). O cliente faz `PUT` das partes direto no storage e depois chama o endpoint de "complete" (TD-03) com `{partNumber, etag}`.
- **Pros:** nenhum byte do upload passa pela API (o requisito "sem segurar a API" é estrutural, não um problema de tuning); as partes podem ser enviadas em paralelo e retentadas individualmente; o mesmo fluxo funciona no S3 em produção.
- **Cons:** o cliente precisa implementar o laço de partes; o bucket precisa de CORS com `ExposeHeaders: ETag` (senão os navegadores não conseguem ler os ETags das partes); as URLs pré-assinadas embutem o host, então é preciso configurar um **endpoint do storage alcançável pelo cliente** (distinto do hostname interno do Compose); o tamanho total só pode ser imposto pela API no initiate (tamanho declarado) e no complete (`HeadObject`/`ListParts`).

### Option B: Protocolo resumível tus (`@tus/server` + `@tus/s3-store`) montado na API
- A API expõe um endpoint tus e faz stream de cada chunk para o multipart do S3 através do `@tus/s3-store`; os clientes usam qualquer cliente tus.
- **Pros:** protocolo resumível padrão, com clientes prontos; o servidor cuida da contabilidade do multipart.
- **Cons:** todo byte ainda passa pelo processo da API (conexões longas, banda e buffering de proxy); não há módulo NestJS oficial (monta-se como handler HTTP cru, fora do pipeline de guards/filtros do projeto); o S3 store não suporta as extensões de checksum/concatenation; adiciona uma dependência com piso de Node ≥20.19.

### Option C: Streaming de `multipart/form-data` pela API (busboy/multer → S3)
- O cliente envia o arquivo para a API, que faz pipe do stream para o S3.
- **Pros:** contrato de cliente mais simples; um único endpoint.
- **Cons:** uma requisição de 10GB ocupa uma conexão da API durante toda a transferência; sem resumabilidade; aplicam-se timeouts de proxy e limites de tamanho de requisição — é exatamente o padrão que o enunciado da fase manda evitar.

**Recommendation:** Option A — é a única opção em que a API fica fora do caminho dos dados, combina com a direção "compatível com S3, trocar o MinIO pelo S3 em produção" e permite retry por parte. A política de tamanho de parte (ex.: 64 MiB → ≈160 partes para 10GB, sempre ≤10.000 partes) e o teto de 10GB de tamanho declarado são limites a fixar no plano; rascunhos abandonados e multiparts incompletos são tratados por uma regra de lifecycle do storage ou por um abort agendado, a ser dimensionado no plano.

**Decision:** A (Direct-to-storage multipart upload with presigned part URLs)

---

## TD-03: Post-Upload Trigger (how processing starts)

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Algo precisa avisar o sistema de que "o arquivo está completo no storage" e enfileirar o job. Este é um contrato entre componentes (API ↔ storage ↔ fila ↔ banco) e define a transição `draft → processing`. Depende do TD-01 (fila) e do TD-02 (multipart upload).

**Options:**

### Option A: Uma chamada explícita de "complete" na API enfileira o job
- O cliente chama `POST /videos/:id/upload/complete` com a lista de partes. A API executa `CompleteMultipartUpload`, verifica tamanho/existência, define `status = processing` e então enfileira o job com `jobId = videoId`.
- **Pros:** funciona de forma idêntica em servidores compatíveis com MinIO e no AWS S3; determinístico e testável ponta a ponta com infra real; as checagens de dono e a validação acontecem na API.
- **Cons:** depende de o cliente chamar o complete (um cliente abandonado deixa um rascunho — ver TD-07); a atualização de status e o enfileiramento são duas escritas (o id de job idempotente mais uma regra de reconciliação para linhas `processing` sem job mitigam isso).

### Option B: Notificação do bucket dispara a fila
- O servidor de storage emite `s3:ObjectCreated:CompleteMultipartUpload` para um destino (webhook/AMQP/Redis), que a API ou um consumidor transforma em job.
- **Pros:** o gatilho de processamento não depende da cooperação do cliente; o enfileiramento fica desacoplado da requisição da API.
- **Cons:** destinos e configuração de notificação são específicos de cada servidor (MinIO ≠ AWS SNS/SQS/EventBridge), então os caminhos local e de produção divergem; as notificações são assíncronas e precisam de idempotência própria; mais difícil de testar de forma determinística.

### Option C: A API faz polling do storage atrás de uploads finalizados
- Uma tarefa agendada examina vídeos `draft` com multipart uploads abertos e completa/enfileira os que parecem prontos.
- **Pros:** não precisa de chamada do cliente.
- **Cons:** a API não tem como saber quando um cliente "terminou" (partes ainda em trânsito); custo e latência do polling; adivinha a semântica de conclusão.

**Recommendation:** Option A — é portável entre implementações de S3 e mantém a máquina de estados sob responsabilidade da API, o que é o mais fácil de verificar com infra real; a janela de dual-write é fechada com um id de job idempotente.

**Decision:** A (Explicit "complete" API call enqueues the job)

---

## TD-04: Video Worker Runtime and FFmpeg Integration

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** O worker é um processo/container separado que consome jobs, executa `ffprobe` (duração e metadados) e `ffmpeg` (thumbnail de um frame), grava o thumbnail no storage e atualiza o banco (diagrama de arquitetura: worker → storage e banco). Também define como o worker lê um arquivo que pode ter 10GB. Depende do TD-01.

**Options:**

### Option A: Worker NestJS standalone no mesmo código, FFmpeg via `child_process.spawn`
- Um segundo entrypoint (`NestFactory.createApplicationContext`, sem HTTP) hospeda o processador da fila e reaproveita entidades, config e repositórios; um serviço `video-worker` no Compose usa a mesma imagem com `ffmpeg` instalado e outro comando. `ffprobe -print_format json` e `ffmpeg -ss <t> -frames:v 1` são invocados diretamente.
- **Pros:** reaproveita entidades/config/validação Joi do TypeORM e as regras de camadas do projeto; sem dependência extra de wrapper; as linhas de comando são explícitas e testáveis; mesma toolchain e setup de testes da API.
- **Cons:** a imagem precisa instalar o FFmpeg; o worker precisa de credenciais de banco e storage; dois entrypoints para manter em sincronia.

### Option B: Mesmo worker, usando uma biblioteca wrapper de FFmpeg para Node
- Mesma hospedagem da Option A, mas o FFmpeg é conduzido por uma API de wrapper.
- **Pros:** API fluente para montar comandos.
- **Cons:** o `fluent-ffmpeg`, a escolha usual, está marcado como deprecated no npm e sem releases recentes; wrappers mais novos são jovens e pequenos — uma peça móvel a mais sobre uma CLI que já é estável.

### Option C: Projeto de worker separado em outro runtime (ex.: Python/Go)
- Serviço independente, com seu próprio cliente de fila e driver de banco.
- **Pros:** isolamento de runtime; liberdade de escolha das ferramentas de mídia.
- **Cons:** duplica entidades, config e conhecimento do schema; quebra a continuidade de "somar uma fase" com os padrões do projeto; segunda toolchain para testar e lintar.

**Recommendation:** Option A, com duas regras operacionais a fixar no plano: (1) o worker lê a origem por uma URL pré-assinada de curta duração (FFmpeg/ffprobe usam leituras HTTP por range), em vez de baixar 10GB para o disco local — a validar contra o servidor de storage escolhido; (2) o thumbnail é um único frame JPEG em ~10% da duração (com um offset fixo como fallback para durações muito curtas ou desconhecidas).

**Decision:** A (NestJS standalone worker + `child_process.spawn` FFmpeg/ffprobe)

---

## TD-05: Unique Public Video Identifier (URL)

**Scope:** Backend

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Cada vídeo precisa de um identificador seguro para URL que nunca colida e que já exista no momento do rascunho (o título não está definido no início do upload). O identificador aparece em rotas públicas consumidas por fases posteriores, então não pode precisar mudar quando o título for editado. A Fase 02 já usa "valor aleatório + constraint única + retry em `23505`" para nicknames (Fase 02 TD-10).

**Options:**

### Option A: ID curto aleatório (ex.: 11 caracteres, base62) em coluna única
- Gerado no servidor com CSPRNG (estilo nanoid) e armazenado em uma coluna `UNIQUE`; em caso de violação de unicidade, o insert é repetido com um novo valor.
- **Pros:** curto, opaco, não enumerável, estável diante de edições de título; reaproveita o padrão de retry em colisão já usado para nicknames.
- **Cons:** uma dependência nova (ou um pequeno gerador próprio); o caminho de retry precisa ser testado.

### Option B: UUID v4 como identificador público
- A chave primária da linha é exposta na URL.
- **Pros:** sem gerador e, na prática, sem tratamento de colisão; já usado em todo o schema.
- **Cons:** URLs de 36 caracteres; expõe a chave interna.

### Option C: Slug derivado do título mais um sufixo
- Slugifica o título e acrescenta um contador/sufixo aleatório quando já existe.
- **Pros:** URLs legíveis.
- **Cons:** não existe título no momento do rascunho e os títulos são editados na Fase 04, o que mudaria ou quebraria as URLs; o tratamento de colisão é mais complexo.

**Recommendation:** Option A — ID curto e opaco com constraint única e retry em colisão: estável diante de edições de título, não enumerável e consistente com o padrão de retry já adotado para nicknames. O UUID interno continua sendo a chave primária e a base das chaves de storage (TD-08).

**Decision:** A (Random short ID in a unique column, retry on collision)

---

## TD-06: Media Delivery — Streaming and Download

**Scope:** Backend

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Os players precisam de requisições HTTP com range (`206 Partial Content`) para iniciar a reprodução e fazer seek sem baixar o arquivo inteiro; os downloads precisam de `Content-Disposition: attachment`. O diagrama de arquitetura mostra o frontend fazendo streaming direto do object storage. Mais adiante a API precisará controlar o acesso unlisted/anônimo (Fases 04–05), então a autorização precisa ser possível antes de servir os bytes. Depende do TD-08.

**Options:**

### Option A: O endpoint da API redireciona para uma URL pré-assinada de GET de curta duração
- `GET /videos/:publicId/stream` (e `/download`) verifica que o vídeo está `ready` e responde com um redirect para uma URL pré-assinada; o storage serve os ranges por conta própria. O download define `ResponseContentDisposition=attachment` na requisição pré-assinada.
- **Pros:** a API fica fora do caminho dos dados (consistente com o diagrama e com o TD-02); o tratamento nativo de `Range` do servidor de storage serve o `206`; a decisão de autorização permanece na API.
- **Cons:** exige um endpoint de storage alcançável pelo cliente no host assinado (mesma preocupação do TD-02); as URLs expiram, então sessões longas pedem a URL de novo via API; o comportamento depende de o player seguir redirects com `Range`.

### Option B: A API faz proxy dos bytes com suporte a range
- A API lê o objeto com um header `Range` e faz pipe do stream, respondendo `206` com `Content-Range`/`Accept-Ranges`.
- **Pros:** uma URL estável; nenhum endpoint de storage exposto aos clientes; controle total para regras de acesso e contagem de visualizações futuras.
- **Cons:** toda a banda de reprodução e download passa pelo processo da API; a API precisa implementar corretamente o parsing de range e o back-pressure.

### Option C: Bucket de leitura pública (ou CDN) endereçado diretamente
- Os objetos são legíveis pela chave, sem assinatura.
- **Pros:** entrega mais simples; trivialmente cacheável.
- **Cons:** não há ponto de autorização, o que conflita com vídeos unlisted/privados em fases posteriores; o identificador passaria a ser o único segredo.

**Recommendation:** Option A — mantém a API fora do caminho dos dados e combina com o diagrama, preservando um ponto de autorização. A Option B é o plano B se seguir redirects se mostrar pouco confiável para o player ou para os testes ponta a ponta.

**Decision:** A (Redirect to a short-lived presigned GET URL)

---

## TD-07: Video Status Lifecycle and Failure Handling

**Scope:** Backend

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** O vídeo passa por `draft → processing → ready | error` e o estado precisa estar refletido no banco. Um job que falha (arquivo corrompido, erro do FFmpeg, queda do worker) precisa de um estado terminal definido e de um motivo visível. Depende do TD-01 (mecânica de retry) e do TD-03 (transições).

**Options:**

### Option A: Enum de status em `videos` + coluna de motivo da falha; a fila cuida dos retries
- Status `draft | processing | ready | error`; o worker define `ready` em caso de sucesso; a fila faz retry com backoff exponencial, e só após a última tentativa o vídeo passa a `error` com `failure_reason`. Um re-enfileiramento manual/administrativo para vídeos em `error` é possível.
- **Pros:** uma linha responde "qual é o estado"; menor schema possível; a lógica de retry fica na fila.
- **Cons:** sem histórico por tentativa no banco (só os registros da própria fila); `failure_reason` é um snapshot do último erro.

### Option B: Enum de status mais uma tabela `video_processing_attempts`
- Mesmos status; cada tentativa é armazenada com início/fim/erro.
- **Pros:** histórico auditável; depuração sem acesso à fila.
- **Cons:** tabela, escritas e testes extras para pouco valor no nível da fase; duplica dados que a fila já guarda.

### Option C: Sem status `error`; vídeos que falham ficam em `processing`
- As falhas só são visíveis na fila.
- **Pros:** menos estados.
- **Cons:** o banco mente sobre vídeos que falharam; usuários e fases posteriores não conseguem distinguir "ainda processando" de "falhou".

**Recommendation:** Option A — reflete o ciclo de vida exigido no banco com o mínimo de schema e mantém a política de retry (tentativas/backoff) na fila escolhida no TD-01. Os valores de tentativas e backoff são parâmetros do plano.

**Decision:** A (Status enum + `failure_reason`; queue handles retries)

---

## TD-08: Storage Layout — Buckets and Object Keys

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** O banco guarda as chaves de storage do arquivo de vídeo e do thumbnail. O layout fixa as políticas de bucket, a nomenclatura das chaves e o que permanece estável se um identificador público ou um título mudar. É um contrato entre API, worker e storage, repetido em env/config, na criação de buckets no Compose e nas colunas da migration.

**Options:**

### Option A: Um bucket privado com chaves prefixadas (`videos/{id}/original.<ext>`, `videos/{id}/thumbnail.jpg`)
- Um único bucket, com chaves construídas a partir do UUID interno.
- **Pros:** uma política e um bucket para criar/configurar (CORS, lifecycle); tudo de um vídeo fica sob um prefixo.
- **Cons:** os thumbnails não podem ser públicos sem abrir o bucket; os thumbnails precisam de URLs assinadas.

### Option B: Dois buckets — `videos` privado, `thumbnails` com leitura pública
- As chaves continuam construídas a partir do UUID interno.
- **Pros:** os thumbnails são diretamente cacheáveis e baratos de listar; os vídeos de origem permanecem privados; as políticas combinam com cada tipo de ativo.
- **Cons:** dois buckets e duas políticas para provisionar e testar; os thumbnails de vídeos unlisted/privados só ficam "adivinháveis" pela chave com UUID.

**Recommendation:** Option A — um único bucket e chaves baseadas no UUID interno (nunca no ID público nem no título, para que renomear nunca mova objetos). Escolha a Option B apenas se os thumbnails precisarem ser servidos sem assinatura nas listagens; essa necessidade pertence a fases posteriores e pode ser atendida criando um novo bucket sem mover vídeos.

**Decision:** A (One private bucket, UUID-based prefixed keys)

---

## TD-09: S3 Client Library and Local Storage Server

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** O projeto fixa o object storage como compatível com S3 e o enunciado da fase diz para rodar MinIO localmente e S3 em produção. **Risco encontrado durante a pesquisa:** a edição community do MinIO entrou em modo de manutenção (dez/2025) e o repositório foi arquivado depois; relatos indicam que as imagens oficiais do Docker Hub/Quay foram retiradas, e neste ambiente `minio/minio:latest` e `quay.io/minio/minio:latest` não resolveram (tags fixadas que foram chutadas na verificação também falharam, então isso não é conclusivo para todas as tags). Imagens de RustFS, SeaweedFS, Garage e uma build MinIO da Chainguard resolveram. Duas coisas são decididas aqui: qual SDK fala com o S3 e qual servidor roda no Compose.

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) + um servidor compatível com S3 mantido
- API e worker usam o SDK oficial contra qualquer endpoint S3 (endpoint configurável, endereçamento path-style); o Compose roda um servidor compatível com S3 mantido (ex.: RustFS, SeaweedFS, Garage) ou um build fixado do MinIO, se for possível obtê-lo.
- **Pros:** o SDK mira o S3 real, então a produção só precisa de configuração; presigning e multipart são de primeira classe; independente de qualquer servidor específico.
- **Cons:** a compatibilidade S3 do servidor local (multipart, `Range` em URL pré-assinada, CORS) precisa ser verificada para cada candidato; desvia da redação "MinIO" do enunciado da fase.

### Option B: SDK JS do MinIO (`minio`) + servidor MinIO
- Usa o cliente e o servidor do próprio MinIO.
- **Pros:** combina literalmente com o enunciado da fase; API simples.
- **Cons:** o servidor está arquivado e suas imagens podem não ser obtíveis (risco de reprodutibilidade para quem clonar o repositório); o cliente é orientado ao MinIO enquanto a produção mira o S3; sem correções de segurança no upstream.

### Option C: AWS SDK v3 + MinIO a partir de um rebuild da comunidade
- Mesmo SDK da Option A; a imagem do servidor vem de um rebuild de terceiros do código-fonte arquivado do MinIO.
- **Pros:** mantém a semântica do MinIO do enunciado continuando baseado na API S3.
- **Cons:** depende de uma imagem de terceiros cuja procedência e longevidade estão fora do controle do projeto; continua sendo um upstream sem manutenção.

**Recommendation:** Option A — prender o cliente à API S3 real via AWS SDK v3 para que o storage seja substituível por configuração, e selecionar o servidor local verificando multipart, leituras com range em URLs pré-assinadas e CORS por meio de uma checagem curta de compatibilidade durante o `plan-resolve`. Como o enunciado cita MinIO, **confirme explicitamente** se um servidor substituto é aceitável.

**Decision:** A (AWS SDK v3 + RustFS as the local S3-compatible server)

**Revisions:**
- 2026-12-21 — Compatibilidade do RustFS verificada (18/18 em teste descartável contra a imagem `rustfs/rustfs:latest`): multipart com URLs pré-assinadas por parte, CORS com `ExposeHeaders: ETag`, `Range` em GET pré-assinado (206 + `Content-Range`), `ResponseContentDisposition=attachment`, `PutBucketLifecycleConfiguration` aceito e devolvido, e `ffprobe`/thumbnail do FFmpeg lendo direto de URL pré-assinada (MP4 com `moov` no fim). Exigência descoberta: o `S3Client` precisa de `requestChecksumCalculation: 'WHEN_REQUIRED'` (e `responseChecksumValidation: 'WHEN_REQUIRED'`); sem isso a URL de `UploadPart` leva `x-amz-checksum-crc32` e o servidor responde 400 `BadDigest`. Não coberto: arquivo de 10GB, limite de 10.000 partes, expiração real da regra de lifecycle e endpoint de storage alcançável por cliente fora do Docker. Rationale: verificação exigida pela recomendação deste TD e pelo TD-04; a Option A segue válida.

---

## TD-10: Abandoned Upload Cleanup (incomplete multiparts and stale drafts)

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** O TD-02 faz o cliente enviar as partes direto ao storage e só a chamada "complete" dispara o processamento (TD-03). Se o cliente desistir antes disso, as partes já enviadas ficam órfãs no storage (e ocupam espaço, até 10GB por upload) e a linha `draft` continua no banco (TD-07). O TD-02 deixou em aberto o mecanismo e o prazo de expiração. Teste feito no RustFS durante a validação: `PutBucketLifecycleConfiguration` com `AbortIncompleteMultipartUpload` é aceito e devolvido por `GetBucketLifecycleConfiguration`; a **expiração efetiva não foi exercitada**, porque o prazo mínimo é de dias.

**Options:**

### Option A: Regra de lifecycle do bucket (`AbortIncompleteMultipartUpload`)
- O bucket recebe uma regra que aborta multipart uploads incompletos após N dias (ex.: 2), aplicada na criação do bucket (`PutBucketLifecycleConfiguration`). Nenhum código de limpeza na API. A linha `draft` no banco permanece até a Fase 04, que trata gestão e remoção de vídeos.
- **Pros:** sem código nem agendamento a manter; é o mecanismo nativo do S3, então vale igual em produção; libera o espaço das partes órfãs sem a API participar.
- **Cons:** o prazo é em dias, não em horas; linhas `draft` órfãs acumulam no banco até a Fase 04; depende de o servidor local honrar a regra (aceita no RustFS, expiração não exercitada).

### Option B: Job agendado na API/worker
- Uma tarefa periódica busca rascunhos expirados, aborta o multipart no storage e remove a linha ou a marca como `error`.
- **Pros:** limpa banco e storage juntos; prazo e política totalmente sob controle do código.
- **Cons:** código e agendamento a mais (scheduler, idempotência, concorrência entre instâncias); superfície de teste maior; mistura uma regra de ciclo de vida de vídeos que a Fase 04 vai redefinir.

### Option C: Não limpar nesta fase
- Registra como risco conhecido e trata em fase posterior.
- **Pros:** zero trabalho agora.
- **Cons:** o storage acumula partes órfãs sem limite, o que é um risco real com arquivos de até 10GB.

**Recommendation:** Option A — usa o mecanismo nativo do S3 para o que é custo de storage (as partes órfãs), sem código novo, e deixa a linha `draft` para a Fase 04, que é dona da gestão de vídeos; a expiração real precisa ser coberta por teste de integração ou documentada como não exercitada.

**Decision:** A (Regra de lifecycle do bucket com `AbortIncompleteMultipartUpload`)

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
| TD-10 | Backend | Abandoned Upload Cleanup | A (Bucket lifecycle rule) | **A (Bucket lifecycle rule with `AbortIncompleteMultipartUpload`)** |

## Dependências entre decisões

- O TD-03 depende do TD-01 e do TD-02; o TD-04 depende do TD-01; o TD-06 depende do TD-08; o TD-07 depende do TD-01 e do TD-03; o TD-10 depende do TD-02 (multipart), do TD-07 (status `draft`) e do TD-09 (servidor que precisa honrar a regra de lifecycle).
- O TD-02 e o TD-06 exigem um **endpoint de storage alcançável pelo cliente**, distinto do hostname interno do Compose; o TD-09 é o dono dessa configuração.

## Itens a verificar no `plan-resolve`

- Versões e APIs das bibliotecas (`bullmq`, `@nestjs/bullmq`, `@aws-sdk/*`) contra o manifest instalado — a consulta via `context7` exigida pelo projeto **não estava disponível nesta sessão** (não configurada no `.mcp.json`), então a análise de opções acima vem de documentação primária encontrada por busca na web e precisa ser reconfirmada lá.
- Se um PUT único no S3 é limitado a 5 GB no AWS S3 (não confirmado diretamente pela busca usada aqui).
- Se o servidor S3 local escolhido suporta multipart, leituras com range em URLs pré-assinadas e CORS com `ExposeHeaders: ETag`.
