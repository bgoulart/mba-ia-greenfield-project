import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import ffmpegConfig from '../config/ffmpeg.config';
import storageConfig from '../config/storage.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { videoSourceKey, videoThumbnailKey } from '../storage/video-keys';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { createMp4Fixture } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { FfmpegService } from './ffmpeg.service';
import { VideoProcessingProcessor } from './video-processing.processor';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideoProcessingProcessor (integration)', () => {
  let module: TestingModule;
  let processor: VideoProcessingProcessor;
  let storage: StorageService;
  let videos: Repository<Video>;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [ffmpegConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        StorageModule,
      ],
      providers: [FfmpegService, VideoProcessingProcessor],
    }).compile();
    await module.init();
    processor = module.get(VideoProcessingProcessor);
    storage = module.get(StorageService);
    videos = module.get(DataSource).getRepository(Video);
  }, 30000);

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(module.get(DataSource));
  });

  async function createProcessingVideo(source: Buffer): Promise<string> {
    const dataSource = module.get(DataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'worker@example.com', password: 'hashed' });
    const channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'Worker', nickname: 'worker', user_id: user.id });
    const { id } = await videos.save({
      public_id: 'workerVid01',
      channel_id: channel.id,
      title: 'My video',
      mime_type: 'video/mp4',
      size_bytes: source.length,
      status: VideoStatus.PROCESSING,
    });
    await storage.putObject(videoSourceKey(id), source, 'video/mp4');
    return id;
  }

  const job = (videoId: string, attemptsMade = 0) =>
    ({ data: { videoId }, attemptsMade, opts: { attempts: 3 } }) as Job<{
      videoId: string;
    }>;

  it('should extract metadata and thumbnail and mark it ready', async () => {
    const id = await createProcessingVideo(createMp4Fixture());

    await processor.process(job(id));

    const video = await videos.findOneByOrFail({ id });
    expect(video.status).toBe(VideoStatus.READY);
    expect(video).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
    });
    expect(video.duration_seconds).toBeGreaterThan(0);
    expect(video.container_format).toContain('mp4');
    expect(video.metadata).toHaveProperty('streams');
    expect(JSON.stringify(video.metadata)).not.toContain('X-Amz-Signature');
    await expect(
      storage.headObject(videoThumbnailKey(id)),
    ).resolves.toMatchObject({ contentType: 'image/jpeg' });
  });

  it('should not touch a video processed before', async () => {
    const id = await createProcessingVideo(createMp4Fixture());
    await processor.process(job(id));
    const { updated_at } = await videos.findOneByOrFail({ id });

    await processor.process(job(id));

    expect((await videos.findOneByOrFail({ id })).updated_at).toEqual(
      updated_at,
    );
  });

  it('should mark a corrupted file as error after the attempts', async () => {
    const id = await createProcessingVideo(Buffer.from('not a video'));
    const failure = await processor
      .process(job(id))
      .then(() => null)
      .catch((error: Error) => error);

    await processor.onFailed(job(id, 3), failure as Error);

    const video = await videos.findOneByOrFail({ id });
    expect(video.status).toBe(VideoStatus.ERROR);
    expect(video.failure_reason).toContain('exit code');
    expect(video.failure_reason).not.toContain('X-Amz-Signature');
  });
});
