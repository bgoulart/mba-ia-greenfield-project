import request from 'supertest';
import { Video } from '../src/videos/entities/video.entity';
import {
  createVideosTestContext,
  type VideosTestContext,
} from './videos-helpers';

interface InitiateBody {
  id: string;
  publicId: string;
  status: string;
  partSize: number;
  parts: { partNumber: number; url: string }[];
  error: string;
}

describe('videos-initiate', () => {
  let context: VideosTestContext;
  let token: string;
  const body = {
    title: 'My video',
    mimeType: 'video/mp4',
    sizeBytes: 150_000_000,
  };

  beforeAll(async () => {
    context = await createVideosTestContext();
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await context.reset();
    ({ token } = await context.createUser('uploader@example.com'));
  });

  const initiate = (payload: object) =>
    request(context.app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);

  const videos = () => context.dataSource.getRepository(Video);

  // 1. Iniciar upload
  test('rejeita-requisicao-sem-token', async () => {
    await request(context.app.getHttpServer())
      .post('/videos')
      .send(body)
      .expect(401);
  });

  test('cria-rascunho-e-devolve-urls-de-parte', async () => {
    const res = await initiate(body).expect(201);
    const result = res.body as InitiateBody;

    expect(result.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.publicId).toMatch(/^[0-9A-Za-z]{11}$/);
    expect(result.status).toBe('draft');
    expect(result.partSize).toBe(67108864);
    expect(result.parts.map((part) => part.partNumber)).toEqual([1, 2, 3]);
    for (const part of result.parts) {
      expect(part.url).toContain('X-Amz-Signature');
    }
    const video = await videos().findOneByOrFail({ id: result.id });
    expect(video.status).toBe('draft');
    expect(video.upload_id).toEqual(expect.any(String));
  });

  test('rejeita-title-ausente', async () => {
    const res = await initiate({ ...body, title: undefined }).expect(400);

    expect((res.body as InitiateBody).error).toBe('VALIDATION_ERROR');
  });

  test('rejeita-tamanho-acima-do-teto', async () => {
    const res = await initiate({ ...body, sizeBytes: 10737418241 }).expect(413);

    expect((res.body as InitiateBody).error).toBe('VIDEO_TOO_LARGE');
    await expect(videos().count()).resolves.toBe(0);
  });

  test('rejeita-mime-nao-suportado', async () => {
    const res = await initiate({ ...body, mimeType: 'video/avi' }).expect(415);

    expect((res.body as InitiateBody).error).toBe('UNSUPPORTED_VIDEO_TYPE');
  });
});
