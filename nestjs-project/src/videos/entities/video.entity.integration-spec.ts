import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'video_owner@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'Owner', nickname: 'owner', user_id: user.id });
  });

  function videoData(overrides: Partial<Video> = {}): Partial<Video> {
    return {
      public_id: 'abc123DEF45',
      channel_id: channel.id,
      title: 'My video',
      mime_type: 'video/mp4',
      size_bytes: 1024,
      ...overrides,
    };
  }

  it('should reject a duplicated public_id', async () => {
    await videoRepository.save(videoData());

    await expect(videoRepository.save(videoData())).rejects.toThrow(
      /unique constraint/,
    );
  });

  it('should reject a channel_id that does not exist', async () => {
    await expect(
      videoRepository.save(
        videoData({ channel_id: '00000000-0000-0000-0000-000000000000' }),
      ),
    ).rejects.toThrow(/foreign key constraint/);
  });

  it('should default status to draft', async () => {
    const { id } = await videoRepository.save(videoData());

    const video = await videoRepository.findOneByOrFail({ id });

    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.failure_reason).toBeNull();
    expect(video.duration_seconds).toBeNull();
  });

  it('should round-trip jsonb metadata and numeric columns as numbers', async () => {
    const metadata = { streams: [{ codec_name: 'h264' }], format: {} };
    const tenGiB = 10 * 1024 * 1024 * 1024;

    const { id } = await videoRepository.save(
      videoData({ metadata, size_bytes: tenGiB, duration_seconds: 12.345 }),
    );
    const video = await videoRepository.findOneByOrFail({ id });

    expect(video.metadata).toEqual(metadata);
    expect(video.size_bytes).toBe(tenGiB);
    expect(video.duration_seconds).toBe(12.345);
  });
});
