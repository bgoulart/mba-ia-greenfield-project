import { randomUUID } from 'crypto';
import request from 'supertest';
import { Video } from '../src/videos/entities/video.entity';
import {
  createVideosTestContext,
  type VideosTestContext,
} from './videos-helpers';

interface Body {
  id: string;
  status: string;
  error: string;
  parts: { partNumber: number; url: string }[];
}

describe('videos-complete', () => {
  let context: VideosTestContext;
  let ownerToken: string;
  let otherToken: string;
  let videoId: string;
  let parts: { partNumber: number; etag: string }[];

  beforeAll(async () => {
    context = await createVideosTestContext();
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await context.reset();
    ({ token: ownerToken } = await context.createUser('owner@example.com'));
    ({ token: otherToken } = await context.createUser('other@example.com'));

    const res = await request(context.app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'My video', mimeType: 'video/mp4', sizeBytes: 1024 })
      .expect(201);
    const draft = res.body as Body;
    videoId = draft.id;
    const upload = await fetch(draft.parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(1024),
    });
    parts = [{ partNumber: 1, etag: upload.headers.get('etag') as string }];
  });

  const complete = (token: string, id = videoId, payload: object = { parts }) =>
    request(context.app.getHttpServer())
      .post(`/videos/${id}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send(payload);

  const errorOf = (res: { body: unknown }) => (res.body as Body).error;

  // 1. Concluir upload
  test('conclui-upload-do-dono', async () => {
    const res = await complete(ownerToken).expect(202);

    expect((res.body as Body).status).toBe('processing');
    const video = await context.dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: videoId });
    expect(video.status).toBe('processing');
    expect(video.upload_id).toBeNull();
  });

  test('rejeita-usuario-que-nao-e-dono', async () => {
    const res = await complete(otherToken).expect(403);

    expect(errorOf(res)).toBe('VIDEO_ACCESS_DENIED');
  });

  test('rejeita-id-inexistente', async () => {
    const res = await complete(ownerToken, randomUUID()).expect(404);

    expect(errorOf(res)).toBe('VIDEO_NOT_FOUND');
  });

  test('rejeita-conclusao-repetida', async () => {
    await complete(ownerToken).expect(202);

    const res = await complete(ownerToken).expect(409);

    expect(errorOf(res)).toBe('INVALID_UPLOAD_STATE');
  });

  test('rejeita-partes-vazias', async () => {
    const res = await complete(ownerToken, videoId, { parts: [] }).expect(400);

    expect(errorOf(res)).toBe('VALIDATION_ERROR');
  });
});
