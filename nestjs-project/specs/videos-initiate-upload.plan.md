---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.9
target_file: test/videos-initiate.e2e-spec.ts
---

# POST /videos Test Plan

## Application Overview

Inicia o upload de um vídeo: cria o rascunho (`draft`) para o canal do usuário autenticado, abre o multipart no storage e devolve as URLs pré-assinadas por parte. O arquivo nunca passa pela API.

## Test Scenarios

### 1. Iniciar upload

**Setup:** `beforeEach` limpa as tabelas de teste; sobe `AppModule` com os filtros globais (`DomainExceptionFilter`, `ValidationExceptionFilter`) e `ValidationPipe`; usuário confirmado e autenticado; RustFS e Redis reais do Compose.

#### 1.1. rejeita-requisicao-sem-token

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. POST /videos sem header Authorization, com body válido
    - expect: status 401

#### 1.2. cria-rascunho-e-devolve-urls-de-parte

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. POST /videos autenticado com { title, mimeType: "video/mp4", sizeBytes: 150000000 }
    - expect: status 201
    - expect: body com id (uuid), publicId (11 caracteres base62), status "draft", partSize 67108864
    - expect: parts com 3 itens numerados de 1 a 3, cada um com url pré-assinada
    - expect: linha em videos com status "draft" e upload_id preenchido

#### 1.3. rejeita-title-ausente

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. POST /videos autenticado sem title
    - expect: status 400
    - expect: body.error "VALIDATION_ERROR"

#### 1.4. rejeita-tamanho-acima-do-teto

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. POST /videos autenticado com sizeBytes 10737418241
    - expect: status 413
    - expect: body.error "VIDEO_TOO_LARGE"
    - expect: nenhuma linha criada em videos

#### 1.5. rejeita-mime-nao-suportado

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. POST /videos autenticado com mimeType "video/avi"
    - expect: status 415
    - expect: body.error "UNSUPPORTED_VIDEO_TYPE"
