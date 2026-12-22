import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { videoSourceKey, videoThumbnailKey } from '../src/storage/video-keys';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import {
  createVideosTestContext,
  seedVideo,
  type VideosTestContext,
} from './videos-helpers';

describe('videos-media', () => {
  let context: VideosTestContext;
  let ready: Video;
  let processing: Video;
  let token: string;

  beforeAll(async () => {
    context = await createVideosTestContext();
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await context.reset();
    const owner = await context.createUser('owner@example.com');
    token = owner.token;
    ready = await seedVideo(context, owner.channelId, {
      status: VideoStatus.READY,
    });
    processing = await seedVideo(context, owner.channelId, {
      status: VideoStatus.PROCESSING,
    });

    const storage = context.app.get(StorageService);
    await storage.putObject(
      videoSourceKey(ready.id),
      Buffer.alloc(1024, 1),
      'video/mp4',
    );
    await storage.putObject(
      videoThumbnailKey(ready.id),
      Buffer.from('jpeg'),
      'image/jpeg',
    );
  });

  const get = (path: string) =>
    request(context.app.getHttpServer()).get(`/videos/${path}`);

  async function redirectOf(media: string): Promise<string> {
    const res = await get(`${ready.public_id}/${media}`).expect(302);
    return res.headers.location;
  }

  // 1. Entrega de mídia
  test('stream-redireciona-e-atende-range', async () => {
    const location = await redirectOf('stream');

    expect(location.startsWith(process.env.STORAGE_ENDPOINT as string)).toBe(
      true,
    );
    const response = await fetch(location, {
      headers: { Range: 'bytes=0-99' },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 0-99/1024');
  });

  test('download-redireciona-como-anexo', async () => {
    const response = await fetch(await redirectOf('download'));

    expect(response.headers.get('content-disposition')).toContain('attachment');
  });

  test('thumbnail-redireciona-para-jpeg', async () => {
    const response = await fetch(await redirectOf('thumbnail'));

    expect(response.headers.get('content-type')).toBe('image/jpeg');
  });

  test('publico-nao-acessa-video-em-processamento', async () => {
    const res = await get(`${processing.public_id}/stream`).expect(404);

    expect(res.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
  });

  test('dono-recebe-409-fora-de-ready', async () => {
    const res = await get(`${processing.public_id}/stream`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);

    expect(res.body).toMatchObject({ error: 'VIDEO_NOT_READY' });
  });
});
