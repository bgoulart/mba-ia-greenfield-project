import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Job } from 'bullmq';
import { Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { StorageService } from '../storage/storage.service';
import { videoSourceKey, videoThumbnailKey } from '../storage/video-keys';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import {
  VIDEO_PROCESSING_QUEUE,
  type VideoProcessJobData,
} from '../videos/queue/video-queue.constants';
import { FfmpegError, FfmpegService } from './ffmpeg.service';

const GENERIC_FAILURE_REASON = 'Video processing failed';

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly ffmpegService: FfmpegService,
  ) {
    super();
  }

  /** Idempotent: running again overwrites metadata and thumbnail. */
  async process(job: Job<VideoProcessJobData>): Promise<void> {
    const { videoId } = job.data;
    const video = await this.videoRepository.findOneBy({ id: videoId });
    if (!video || video.status === VideoStatus.READY) {
      this.logger.warn(`Skipping video ${videoId}: missing or already ready`);
      return;
    }

    const url = await this.storageService.presignSourceUrl(
      videoSourceKey(videoId),
    );
    const probe = await this.ffmpegService.probe(url);
    const thumbnail = await this.ffmpegService.extractThumbnail(
      url,
      probe.durationSeconds,
    );
    await this.storageService.putObject(
      videoThumbnailKey(videoId),
      thumbnail,
      'image/jpeg',
    );

    await this.videoRepository.update(videoId, {
      status: VideoStatus.READY,
      failure_reason: null,
      duration_seconds: probe.durationSeconds,
      width: probe.width,
      height: probe.height,
      video_codec: probe.videoCodec,
      container_format: probe.containerFormat,
      metadata: probe.metadata,
    } as QueryDeepPartialEntity<Video>);
    this.logger.log(`Video ${videoId} is ready`);
  }

  /** Fires on every failed attempt; only the last one changes the status. */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<VideoProcessJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { videoId } = job.data;
    this.logger.error(
      `Attempt ${job.attemptsMade} of video ${videoId} failed: ${error.message}`,
    );
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;

    try {
      await this.videoRepository.update(
        { id: videoId, status: VideoStatus.PROCESSING },
        {
          status: VideoStatus.ERROR,
          // Shown to the owner: internal errors are not exposed.
          failure_reason:
            error instanceof FfmpegError
              ? error.message
              : GENERIC_FAILURE_REASON,
        },
      );
    } catch (updateError) {
      // BullMQ does not await event listeners: a rejection would be unhandled.
      this.logger.error(
        `Could not mark video ${videoId} as failed`,
        updateError instanceof Error ? updateError.stack : String(updateError),
      );
    }
  }
}
