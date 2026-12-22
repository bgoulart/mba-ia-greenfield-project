import { Job } from 'bullmq';
import { VideoStatus } from '../videos/entities/video.entity';
import { FfmpegError } from './ffmpeg.service';
import { VideoProcessingProcessor } from './video-processing.processor';

describe('VideoProcessingProcessor', () => {
  const repository = { findOneBy: jest.fn(), update: jest.fn() };
  const storage = { presignSourceUrl: jest.fn(), putObject: jest.fn() };
  const ffmpeg = { probe: jest.fn(), extractThumbnail: jest.fn() };
  const processor = new VideoProcessingProcessor(
    repository as never,
    storage as never,
    ffmpeg as never,
  );
  const job = (attemptsMade = 0) =>
    ({
      data: { videoId: 'video-id' },
      attemptsMade,
      opts: { attempts: 3 },
    }) as Job<{ videoId: string }>;

  beforeEach(() => {
    jest.resetAllMocks();
    repository.findOneBy.mockResolvedValue({ status: VideoStatus.PROCESSING });
    storage.presignSourceUrl.mockResolvedValue('url');
    ffmpeg.probe.mockResolvedValue({
      durationSeconds: 30,
      width: 640,
      height: 360,
      videoCodec: 'h264',
      containerFormat: 'mp4',
      metadata: { streams: [] },
    });
    ffmpeg.extractThumbnail.mockResolvedValue(Buffer.from('jpeg'));
  });

  it('should move a processing video to ready', async () => {
    await processor.process(job());

    expect(storage.putObject).toHaveBeenCalledWith(
      'videos/video-id/thumbnail.jpg',
      Buffer.from('jpeg'),
      'image/jpeg',
    );
    expect(repository.update).toHaveBeenCalledWith(
      'video-id',
      expect.objectContaining({
        status: VideoStatus.READY,
        duration_seconds: 30,
        video_codec: 'h264',
      }),
    );
  });

  it('should ignore a video that is already ready', async () => {
    repository.findOneBy.mockResolvedValue({ status: VideoStatus.READY });

    await processor.process(job());

    expect(ffmpeg.probe).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('should rethrow so the queue retries, keeping the status', async () => {
    ffmpeg.probe.mockRejectedValue(new FfmpegError('broken'));

    await expect(processor.process(job())).rejects.toThrow('broken');
    await processor.onFailed(job(1), new FfmpegError('broken'));

    expect(repository.update).not.toHaveBeenCalled();
  });

  it('should mark error with the reason after the last attempt', async () => {
    await processor.onFailed(job(3), new FfmpegError('broken'));

    expect(repository.update).toHaveBeenCalledWith(
      { id: 'video-id', status: VideoStatus.PROCESSING },
      { status: VideoStatus.ERROR, failure_reason: 'broken' },
    );
  });

  it('should not expose internal error messages', async () => {
    await processor.onFailed(job(3), new Error('password for db is wrong'));

    expect(repository.update).toHaveBeenCalledWith(expect.anything(), {
      status: VideoStatus.ERROR,
      failure_reason: 'Video processing failed',
    });
  });
});
