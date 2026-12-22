---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-21T17:42:55-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T17:42:22-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: "Política de acesso a stream/download e a vídeos não-ready indefinida"
    resolved_by: clarification
  - id: AMB-2
    status: resolved
    summary: "Quais metadados do ffprobe são persistidos e em que formato"
    resolved_by: clarification
  - id: AMB-3
    status: resolved
    summary: "Contrato do initiate: formatos aceitos e origem do título do rascunho"
    resolved_by: clarification
  - id: MD-1
    status: resolved
    summary: "Sem decisão para limpeza de rascunhos e multiparts abandonados"
    resolved_by: phase-03-videos/TD-10
  - id: OQ-1
    status: resolved
    summary: "Compatibilidade do RustFS com multipart, Range e CORS não verificada"
    resolved_by: phase-03-videos/TD-09
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **AMB-1** _(resolved_by clarification)_ — Política de acesso a stream/download e a vídeos não-ready. Esclarecimento do usuário: `stream` e `download` são **públicos** (`@Public()`, sem login) para vídeo em `ready`. Vídeo inexistente ou fora de `ready` (`draft`, `processing`, `error`) responde **404 ao público**; o **dono autenticado do vídeo recebe 409** com o status atual. A Authorization Matrix da fase deve refletir isso; a visibilidade pública/unlisted só chega na Fase 04.
- **AMB-2** _(resolved_by clarification)_ — Metadados do ffprobe persistidos. Esclarecimento do usuário: **colunas tipadas essenciais** (duração, largura, altura, codec de vídeo, tamanho e contêiner) **mais uma coluna JSONB** com a saída completa do `ffprobe`.
- **AMB-3** _(resolved_by clarification)_ — Contrato do initiate. Esclarecimento do usuário: aceita apenas os MIME `video/mp4`, `video/webm`, `video/quicktime` e `video/x-matroska` (lista numa constante; demais são rejeitados no initiate com erro de domínio). O **título é enviado pelo cliente no initiate e é obrigatório**; o rascunho nasce com esse título.
- **MD-1** _(resolved_by phase-03-videos/TD-10)_ — Sem decisão para limpeza de rascunhos e multiparts abandonados.
- **OQ-1** _(resolved_by phase-03-videos/TD-09)_ — Compatibilidade do RustFS com multipart, Range e CORS. Resolvida por **Revisão no TD-09** (2026-12-21): 18/18 verificações passaram; o `S3Client` exige `requestChecksumCalculation: 'WHEN_REQUIRED'`. Option A mantida.
