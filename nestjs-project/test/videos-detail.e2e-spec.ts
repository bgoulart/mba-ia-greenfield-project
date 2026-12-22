import request from 'supertest';
import { VideoStatus } from '../src/videos/entities/video.entity';
import {
  createVideosTestContext,
  seedVideo,
  type VideosTestContext,
} from './videos-helpers';

describe('videos-detail', () => {
  let context: VideosTestContext;
  let channelId: string;
  let token: string;

  beforeAll(async () => {
    context = await createVideosTestContext();
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await context.reset();
    ({ channelId, token } = await context.createUser('owner@example.com'));
  });

  const get = (publicId: string, bearer?: string) => {
    const req = request(context.app.getHttpServer()).get(`/videos/${publicId}`);
    return bearer ? req.set('Authorization', `Bearer ${bearer}`) : req;
  };

  // 1. Consultar vídeo
  test('publico-ve-video-ready-com-metadados', async () => {
    const video = await seedVideo(context, channelId, {
      status: VideoStatus.READY,
      duration_seconds: 12.5,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
      metadata: { streams: [] },
    });

    const res = await get(video.public_id).expect(200);

    expect(res.body).toMatchObject({
      durationSeconds: 12.5,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
    });
    expect(res.body).not.toHaveProperty('metadata');
    expect(res.body).not.toHaveProperty('upload_id');
  });

  test('publico-nao-ve-video-em-processamento', async () => {
    const video = await seedVideo(context, channelId, {
      status: VideoStatus.PROCESSING,
    });

    const res = await get(video.public_id).expect(404);

    expect(res.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
  });

  test('dono-ve-video-em-processamento', async () => {
    const video = await seedVideo(context, channelId, {
      status: VideoStatus.PROCESSING,
    });

    const res = await get(video.public_id, token).expect(200);

    expect(res.body).toMatchObject({ status: 'processing' });
  });

  test('dono-ve-motivo-da-falha', async () => {
    const video = await seedVideo(context, channelId, {
      status: VideoStatus.ERROR,
      failure_reason: 'Invalid data found when processing input',
    });

    const res = await get(video.public_id, token).expect(200);

    expect(res.body).toMatchObject({
      failureReason: 'Invalid data found when processing input',
    });
  });
});
