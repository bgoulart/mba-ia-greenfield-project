---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.12
target_file: test/videos-media.e2e-spec.ts
---

# GET /videos/:publicId/{stream,download,thumbnail} Test Plan

## Application Overview

Entrega de mídia por redirecionamento (302) para URLs pré-assinadas de curta duração no storage; o storage atende `Range`. Público só acessa `ready`; o dono recebe 409 fora de `ready`.

## Test Scenarios

### 1. Entrega de mídia

**Setup:** `beforeEach` limpa as tabelas de teste; sobe `AppModule` com filtros globais; vídeo `ready` semeado no Postgres com o objeto de origem e o thumbnail gravados no RustFS real; vídeo `processing` semeado para os casos negativos.

#### 1.1. stream-redireciona-e-atende-range

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId/stream de um vídeo ready, sem token, sem seguir redirect
    - expect: status 302
    - expect: header Location apontando para o storage
  2. GET na URL de Location com Range: bytes=0-99
    - expect: status 206
    - expect: header Content-Range presente

#### 1.2. download-redireciona-como-anexo

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId/download de um vídeo ready, sem seguir redirect
    - expect: status 302
  2. GET na URL de Location
    - expect: header Content-Disposition contendo attachment

#### 1.3. thumbnail-redireciona-para-jpeg

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId/thumbnail de um vídeo ready, sem seguir redirect
    - expect: status 302
  2. GET na URL de Location
    - expect: header Content-Type image/jpeg

#### 1.4. publico-nao-acessa-video-em-processamento

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId/stream de um vídeo processing, sem token
    - expect: status 404
    - expect: body.error "VIDEO_NOT_FOUND"

#### 1.5. dono-recebe-409-fora-de-ready

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId/stream de um vídeo processing, com token do dono
    - expect: status 409
    - expect: body.error "VIDEO_NOT_READY"
