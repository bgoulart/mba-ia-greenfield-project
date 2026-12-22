---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.11
target_file: test/videos-detail.e2e-spec.ts
---

# GET /videos/:publicId Test Plan

## Application Overview

Devolve detalhes e status do vídeo. O público só enxerga vídeos `ready`; o dono enxerga qualquer status.

## Test Scenarios

### 1. Consultar vídeo

**Setup:** `beforeEach` limpa as tabelas de teste; sobe `AppModule` com filtros globais; vídeos semeados diretamente no Postgres nos status `ready`, `processing` e `error` (com metadados e failure_reason), de propriedade de um usuário autenticado (dono).

#### 1.1. publico-ve-video-ready-com-metadados

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId de um vídeo ready, sem token
    - expect: status 200
    - expect: body com durationSeconds, width, height, videoCodec e containerFormat preenchidos

#### 1.2. publico-nao-ve-video-em-processamento

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId de um vídeo processing, sem token
    - expect: status 404
    - expect: body.error "VIDEO_NOT_FOUND"

#### 1.3. dono-ve-video-em-processamento

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId de um vídeo processing, com token do dono
    - expect: status 200
    - expect: body.status "processing"

#### 1.4. dono-ve-motivo-da-falha

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-21T23:57:32Z

**Steps:**
  1. GET /videos/:publicId de um vídeo error, com token do dono
    - expect: status 200
    - expect: body.failureReason não vazio
