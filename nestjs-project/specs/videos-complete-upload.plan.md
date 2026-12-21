---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.10
target_file: test/videos-complete.e2e-spec.ts
---

# POST /videos/:id/complete Test Plan

## Application Overview

Conclui o upload multipart: valida dono e estado, fecha o multipart no storage, confere o tamanho e enfileira o processamento, deixando o vídeo em `processing`.

## Test Scenarios

### 1. Concluir upload

**Setup:** `beforeEach` limpa as tabelas de teste; sobe `AppModule` com filtros globais e `ValidationPipe`; dois usuários autenticados (dono e outro); rascunho criado por POST /videos e partes enviadas por PUT nas URLs pré-assinadas para o RustFS real; fila Redis real.

#### 1.1. conclui-upload-do-dono

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. Dono chama POST /videos/:id/complete com as partes e ETags enviados
    - expect: status 202
    - expect: body.status "processing"
    - expect: linha em videos com status "processing" e upload_id nulo

#### 1.2. rejeita-usuario-que-nao-e-dono

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. Outro usuário autenticado chama POST /videos/:id/complete
    - expect: status 403
    - expect: body.error "VIDEO_ACCESS_DENIED"

#### 1.3. rejeita-id-inexistente

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. Dono chama POST /videos/<uuid inexistente>/complete
    - expect: status 404
    - expect: body.error "VIDEO_NOT_FOUND"

#### 1.4. rejeita-conclusao-repetida

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. Dono conclui o upload com sucesso
  2. Dono chama POST /videos/:id/complete novamente
    - expect: status 409
    - expect: body.error "INVALID_UPLOAD_STATE"

#### 1.5. rejeita-partes-vazias

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. Dono chama POST /videos/:id/complete com parts []
    - expect: status 400
    - expect: body.error "VALIDATION_ERROR"
