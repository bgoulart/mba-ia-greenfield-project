import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import ffmpegConfig from '../config/ffmpeg.config';
import storageConfig from '../config/storage.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { videoSourceKey } from '../storage/video-keys';
import { createMp4Fixture } from '../test/video-fixtures';
import { FfmpegError, FfmpegService } from './ffmpeg.service';

describe('FfmpegService (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;
  let service: FfmpegService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [ffmpegConfig, storageConfig],
        }),
        StorageModule,
      ],
      providers: [FfmpegService],
    }).compile();
    await module.init();
    storage = module.get(StorageService);
    service = module.get(FfmpegService);
  }, 30000);

  afterAll(async () => {
    await module.close();
  });

  async function sourceUrl(body: Buffer): Promise<string> {
    const key = videoSourceKey(randomUUID());
    await storage.putObject(key, body, 'video/mp4');
    return storage.presignSourceUrl(key);
  }

  it('should probe an MP4 served by the storage', async () => {
    const result = await service.probe(await sourceUrl(createMp4Fixture()));

    expect(result).toMatchObject({
      width: 320,
      height: 240,
      videoCodec: 'h264',
      containerFormat: expect.stringContaining('mp4') as string,
    });
    expect(result.durationSeconds).toBeCloseTo(2, 0);
  });

  it('should extract a JPEG thumbnail', async () => {
    const url = await sourceUrl(createMp4Fixture());

    const image = await service.extractThumbnail(url, 2);

    expect([image[0], image[1]]).toEqual([0xff, 0xd8]);
  });

  it('should reject a file that is not a video', async () => {
    const url = await sourceUrl(Buffer.from('this is not a video'));

    await expect(service.probe(url)).rejects.toThrow(FfmpegError);
  });

  it('should refuse a playlist disguised as a video', async () => {
    const playlist = '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n';
    const url = await sourceUrl(Buffer.from(playlist));

    await expect(service.probe(url)).rejects.toThrow(FfmpegError);
  });
});
