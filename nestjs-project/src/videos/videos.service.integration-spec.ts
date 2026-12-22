import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import appConfig from '../config/app.config';
import authConfig from '../config/auth.config';
import mailConfig from '../config/mail.config';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import {
  InvalidUploadStateException,
  IncompleteUploadException,
} from './exceptions/video.exceptions';
import { VIDEO_PROCESSING_QUEUE } from './queue/video-queue.constants';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideosService (integration)', () => {
  const originalEnv = { ...process.env };
  let module: TestingModule;
  let service: VideosService;
  let dataSource: DataSource;
  let userId: string;
  let queue: Queue;

  beforeAll(async () => {
    // Pre-signed URLs are consumed from inside the Compose network here.
    process.env.STORAGE_PUBLIC_ENDPOINT = process.env.STORAGE_ENDPOINT;

    // Keeps the running video-worker from consuming the jobs of this suite.
    process.env.QUEUE_PREFIX = 'bull-test';

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [appConfig, authConfig, mailConfig, storageConfig, queueConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    await module.init();
    service = module.get(VideosService);
    dataSource = module.get(DataSource);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  }, 30000);

  afterAll(async () => {
    await module.close();
    process.env = originalEnv;
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'uploader@example.com', password: 'hashed' });
    await dataSource
      .getRepository(Channel)
      .save({ name: 'Uploader', nickname: 'uploader', user_id: user.id });
    userId = user.id;
  });

  describe('initiateUpload', () => {
    const dto = { title: 'My video', mimeType: 'video/mp4', sizeBytes: 1024 };

    it('should persist the draft with its upload id', async () => {
      const result = await service.initiateUpload(userId, dto);

      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: result.id });
      expect(video.status).toBe(VideoStatus.DRAFT);
      expect(video.title).toBe('My video');
      expect(video.upload_id).toEqual(expect.any(String));
      expect(video.public_id).toBe(result.publicId);
    });

    it('should return part URLs that accept the upload', async () => {
      const { parts } = await service.initiateUpload(userId, dto);

      const response = await fetch(parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(dto.sizeBytes),
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('etag')).toEqual(expect.any(String));
    });

    it('should give videos with the same title different public ids', async () => {
      const first = await service.initiateUpload(userId, dto);
      const second = await service.initiateUpload(userId, dto);

      expect(first.publicId).not.toBe(second.publicId);
    });
  });

  describe('completeUpload', () => {
    async function uploadDraft(declaredSize: number, sentSize: number) {
      const { id, parts } = await service.initiateUpload(userId, {
        title: 'My video',
        mimeType: 'video/mp4',
        sizeBytes: declaredSize,
      });
      const response = await fetch(parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(sentSize),
      });
      return {
        id,
        dto: {
          parts: [
            { partNumber: 1, etag: response.headers.get('etag') as string },
          ],
        },
      };
    }

    const findVideo = (id: string) =>
      dataSource.getRepository(Video).findOneByOrFail({ id });

    it('should persist processing and keep a single job', async () => {
      const { id, dto } = await uploadDraft(1024, 1024);

      await service.completeUpload(userId, id, dto);
      await expect(service.completeUpload(userId, id, dto)).rejects.toThrow(
        InvalidUploadStateException,
      );

      const video = await findVideo(id);
      expect(video.status).toBe(VideoStatus.PROCESSING);
      expect(video.upload_id).toBeNull();
      const jobs = await queue.getJobs();
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        id,
        name: 'video.process',
        data: { videoId: id },
      });
    });

    it('should stay a draft when the size differs', async () => {
      const { id, dto } = await uploadDraft(2048, 1024);

      await expect(service.completeUpload(userId, id, dto)).rejects.toThrow(
        IncompleteUploadException,
      );

      expect((await findVideo(id)).status).toBe(VideoStatus.DRAFT);
    });

    it('should reject an ETag that does not match', async () => {
      const { id } = await uploadDraft(1024, 1024);

      await expect(
        service.completeUpload(userId, id, {
          parts: [
            { partNumber: 1, etag: '"00000000000000000000000000000000"' },
          ],
        }),
      ).rejects.toThrow(IncompleteUploadException);
    });
  });

  describe('media URLs', () => {
    async function createReadyVideo(): Promise<string> {
      const { id, publicId, parts } = await service.initiateUpload(userId, {
        title: 'My video',
        mimeType: 'video/mp4',
        sizeBytes: 1024,
      });
      const response = await fetch(parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(1024),
      });
      await service.completeUpload(userId, id, {
        parts: [
          { partNumber: 1, etag: response.headers.get('etag') as string },
        ],
      });
      await dataSource
        .getRepository(Video)
        .update(id, { status: VideoStatus.READY });
      return publicId;
    }

    it('should return a stream URL that answers Range requests', async () => {
      const url = await service.getStreamUrl(await createReadyVideo());

      const response = await fetch(url, { headers: { Range: 'bytes=0-99' } });

      expect(response.status).toBe(206);
    });

    it('should return a download URL sent as an attachment', async () => {
      const url = await service.getDownloadUrl(await createReadyVideo());

      const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });

      expect(response.headers.get('content-disposition')).toContain(
        'attachment',
      );
    });
  });
});
