import request from 'supertest';
import { createMp4Fixture } from '../src/test/video-fixtures';
import {
  createVideosTestContext,
  type VideosTestContext,
} from './videos-helpers';

/**
 * Full cycle against the real RustFS, Redis, Postgres and the Compose
 * `video-worker`, which must be running.
 *
 * Not exercised here: the real expiration of the bucket lifecycle rule and a
 * 10 GiB file (phase-03-videos/TD-09, revision).
 */
interface InitiateBody {
  id: string;
  publicId: string;
  parts: { partNumber: number; url: string }[];
}

interface DetailBody {
  status: string;
  failureReason: string | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
}

const PROCESSING_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 500;

describe('videos-pipeline', () => {
  let context: VideosTestContext;
  let token: string;

  beforeAll(async () => {
    // The default prefix is the one consumed by the video-worker.
    context = await createVideosTestContext(process.env.QUEUE_PREFIX || 'bull');
    await context.reset();
    ({ token } = await context.createUser('pipeline@example.com'));
  });

  afterAll(async () => {
    await context.app.close();
  });

  const api = () => request(context.app.getHttpServer());
  const authorization = () => ({ Authorization: `Bearer ${token}` });

  /** The file goes straight to the storage; the API only receives ETags. */
  async function upload(file: Buffer): Promise<InitiateBody> {
    const res = await api()
      .post('/videos')
      .set(authorization())
      .send({
        title: 'Pipeline video',
        mimeType: 'video/mp4',
        sizeBytes: file.length,
      })
      .expect(201);
    const video = res.body as InitiateBody;

    const response = await fetch(video.parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(file),
    });
    await api()
      .post(`/videos/${video.id}/complete`)
      .set(authorization())
      .send({
        parts: [{ partNumber: 1, etag: response.headers.get('etag') }],
      })
      .expect(202);
    return video;
  }

  async function waitForStatus(
    publicId: string,
    expected: 'ready' | 'error',
  ): Promise<DetailBody> {
    const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
    let body: DetailBody;
    do {
      const res = await api()
        .get(`/videos/${publicId}`)
        .set(authorization())
        .expect(200);
      body = res.body as DetailBody;
      if (body.status === expected) return body;
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    } while (Date.now() < deadline);

    throw new Error(
      `Video stayed "${body.status}" instead of "${expected}". Is video-worker running?`,
    );
  }

  it(
    'should process an uploaded MP4 and deliver it',
    async () => {
      const file = createMp4Fixture();
      const { publicId } = await upload(file);

      const video = await waitForStatus(publicId, 'ready');

      expect(video).toMatchObject({
        width: 320,
        height: 240,
        videoCodec: 'h264',
      });
      expect(video.durationSeconds).toBeGreaterThan(0);

      const stream = await api().get(`/videos/${publicId}/stream`).expect(302);
      const partial = await fetch(stream.headers.location, {
        headers: { Range: 'bytes=0-99' },
      });
      expect(partial.status).toBe(206);

      const download = await api()
        .get(`/videos/${publicId}/download`)
        .expect(302);
      const attachment = await fetch(download.headers.location);
      expect(attachment.headers.get('content-disposition')).toContain(
        'attachment',
      );
      expect(Buffer.from(await attachment.arrayBuffer())).toEqual(file);

      const thumbnail = await api()
        .get(`/videos/${publicId}/thumbnail`)
        .expect(302);
      const image = await fetch(thumbnail.headers.location);
      expect(image.headers.get('content-type')).toBe('image/jpeg');
    },
    PROCESSING_TIMEOUT_MS * 2,
  );

  it(
    'should end a file that is not a video in error',
    async () => {
      const { publicId } = await upload(Buffer.from('this is not a video'));

      const video = await waitForStatus(publicId, 'error');

      expect(video.failureReason).toEqual(expect.any(String));
      await api().get(`/videos/${publicId}/stream`).expect(404);
    },
    PROCESSING_TIMEOUT_MS * 2,
  );
});
