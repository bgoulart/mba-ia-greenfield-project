import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { StorageService, type UploadedPart } from '../storage/storage.service';
import { videoSourceKey, videoThumbnailKey } from '../storage/video-keys';
import type { CompleteUploadDto } from './dto/complete-upload.dto';
import type { InitiateUploadDto } from './dto/initiate-upload.dto';
import { Video, VideoStatus } from './entities/video.entity';
import {
  IncompleteUploadException,
  InvalidUploadStateException,
  PublicIdGenerationFailedException,
  StorageUnavailableException,
  UnsupportedVideoTypeException,
  VideoAccessDeniedException,
  VideoNotFoundException,
  VideoNotReadyException,
  VideoTooLargeException,
} from './exceptions/video.exceptions';
import { generatePublicId } from './public-id.util';
import {
  VIDEO_PROCESS_JOB,
  VIDEO_PROCESSING_QUEUE,
  type VideoProcessJobData,
} from './queue/video-queue.constants';
import {
  ACCEPTED_VIDEO_MIME_TYPES,
  INVALID_PARTS_ERRORS,
  MAX_VIDEO_SIZE_BYTES,
  PUBLIC_ID_MAX_ATTEMPTS,
  VIDEO_FILE_EXTENSIONS,
} from './videos.constants';

const PG_UNIQUE_VIOLATION = '23505';

export interface InitiatedUpload {
  id: string;
  publicId: string;
  status: VideoStatus;
  partSize: number;
  parts: { partNumber: number; url: string }[];
}

export interface CompletedUpload {
  id: string;
  publicId: string;
  status: VideoStatus;
}

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    @Inject(storageConfig.KEY)
    private readonly storage: ConfigType<typeof storageConfig>,
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly processingQueue: Queue<VideoProcessJobData>,
    @Inject(queueConfig.KEY)
    private readonly queue: ConfigType<typeof queueConfig>,
  ) {}

  async initiateUpload(
    userId: string,
    dto: InitiateUploadDto,
  ): Promise<InitiatedUpload> {
    if (!ACCEPTED_VIDEO_MIME_TYPES.includes(dto.mimeType)) {
      throw new UnsupportedVideoTypeException();
    }
    if (dto.sizeBytes > MAX_VIDEO_SIZE_BYTES) {
      throw new VideoTooLargeException();
    }

    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      // Every account gets a channel on registration.
      throw new Error(`User ${userId} has no channel`);
    }

    const video = await this.createDraft(channel.id, dto);
    const parts = await this.openMultipartUpload(video, dto);

    return {
      id: video.id,
      publicId: video.public_id,
      status: video.status,
      partSize: this.storage.partSizeBytes,
      parts,
    };
  }

  async completeUpload(
    userId: string,
    videoId: string,
    dto: CompleteUploadDto,
  ): Promise<CompletedUpload> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId },
      relations: { channel: true },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    if (video.channel.user_id !== userId) {
      throw new VideoAccessDeniedException();
    }
    const uploadId = video.upload_id;
    if (video.status !== VideoStatus.DRAFT || !uploadId) {
      throw new InvalidUploadStateException();
    }

    const sizeBytes = await this.assembleSource(video, uploadId, dto.parts);
    if (sizeBytes !== video.size_bytes) {
      throw new IncompleteUploadException();
    }

    await this.videoRepository.update(video.id, {
      status: VideoStatus.PROCESSING,
      size_bytes: sizeBytes,
      upload_id: null,
    });
    await this.enqueueProcessing(video.id, uploadId);

    return {
      id: video.id,
      publicId: video.public_id,
      status: VideoStatus.PROCESSING,
    };
  }

  /** Details and status: the owner sees any status, others only ready. */
  async findVisibleByPublicId(
    publicId: string,
    viewerUserId?: string,
  ): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId },
      relations: { channel: true },
    });
    const isOwner = !!viewerUserId && video?.channel.user_id === viewerUserId;
    if (!video || (video.status !== VideoStatus.READY && !isOwner)) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  /**
   * Media access: only ready videos can be delivered. The owner is told the
   * status of the others, which do not exist for anyone else.
   */
  async findByPublicIdForViewer(
    publicId: string,
    viewerUserId?: string,
  ): Promise<Video> {
    const video = await this.findVisibleByPublicId(publicId, viewerUserId);
    if (video.status !== VideoStatus.READY) {
      throw new VideoNotReadyException(video.status);
    }
    return video;
  }

  async getStreamUrl(publicId: string, viewerUserId?: string): Promise<string> {
    const video = await this.findByPublicIdForViewer(publicId, viewerUserId);
    return this.storageService.presignGetObject(videoSourceKey(video.id));
  }

  async getDownloadUrl(
    publicId: string,
    viewerUserId?: string,
  ): Promise<string> {
    const video = await this.findByPublicIdForViewer(publicId, viewerUserId);
    const extension = VIDEO_FILE_EXTENSIONS[video.mime_type];
    return this.storageService.presignGetObject(videoSourceKey(video.id), {
      disposition: 'attachment',
      filename: `${video.title}.${extension}`,
    });
  }

  async getThumbnailUrl(
    publicId: string,
    viewerUserId?: string,
  ): Promise<string> {
    const video = await this.findByPublicIdForViewer(publicId, viewerUserId);
    return this.storageService.presignGetObject(videoThumbnailKey(video.id));
  }

  /** Completes the multipart upload and returns the size of the object. */
  private async assembleSource(
    video: Video,
    uploadId: string,
    parts: UploadedPart[],
  ): Promise<number> {
    const key = videoSourceKey(video.id);
    try {
      await this.storageService.completeMultipartUpload(key, uploadId, parts);
    } catch (error) {
      // A retry after a later failure finds the upload already assembled.
      const assembled = isErrorNamed(error, 'NoSuchUpload')
        ? await this.storageService.headObject(key).catch(() => null)
        : null;
      if (assembled) return assembled.sizeBytes;

      if (INVALID_PARTS_ERRORS.some((name) => isErrorNamed(error, name))) {
        throw new IncompleteUploadException();
      }
      throw this.storageUnavailable(`complete video ${video.id}`, error);
    }

    try {
      return (await this.storageService.headObject(key)).sizeBytes;
    } catch (error) {
      throw this.storageUnavailable(`inspect video ${video.id}`, error);
    }
  }

  private async enqueueProcessing(
    videoId: string,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.processingQueue.add(
        VIDEO_PROCESS_JOB,
        { videoId },
        {
          jobId: videoId,
          attempts: this.queue.attempts,
          backoff: { type: 'exponential', delay: this.queue.backoffDelayMs },
        },
      );
    } catch (error) {
      // Back to draft, so the client can call complete again.
      await this.videoRepository.update(videoId, {
        status: VideoStatus.DRAFT,
        upload_id: uploadId,
      });
      throw this.storageUnavailable(`enqueue video ${videoId}`, error);
    }
  }

  private storageUnavailable(
    action: string,
    error: unknown,
  ): StorageUnavailableException {
    this.logger.error(
      `Failed to ${action}`,
      error instanceof Error ? error.stack : String(error),
    );
    return new StorageUnavailableException();
  }

  private async createDraft(
    channelId: string,
    dto: InitiateUploadDto,
  ): Promise<Video> {
    for (let attempt = 1; attempt <= PUBLIC_ID_MAX_ATTEMPTS; attempt++) {
      try {
        return await this.videoRepository.save(
          this.videoRepository.create({
            public_id: generatePublicId(),
            channel_id: channelId,
            title: dto.title,
            mime_type: dto.mimeType,
            size_bytes: dto.sizeBytes,
            status: VideoStatus.DRAFT,
          }),
        );
      } catch (error) {
        if (!isPublicIdCollision(error)) throw error;
      }
    }
    throw new PublicIdGenerationFailedException();
  }

  private async openMultipartUpload(
    video: Video,
    dto: InitiateUploadDto,
  ): Promise<InitiatedUpload['parts']> {
    const key = videoSourceKey(video.id);
    try {
      const uploadId = await this.storageService.createMultipartUpload(
        key,
        dto.mimeType,
      );
      const partCount = Math.ceil(dto.sizeBytes / this.storage.partSizeBytes);
      const parts = await Promise.all(
        Array.from({ length: partCount }, async (_, index) => ({
          partNumber: index + 1,
          url: await this.storageService.presignUploadPart(
            key,
            uploadId,
            index + 1,
          ),
        })),
      );
      await this.videoRepository.update(video.id, { upload_id: uploadId });
      return parts;
    } catch (error) {
      this.logger.error(
        `Failed to open the upload of video ${video.id}`,
        error instanceof Error ? error.stack : String(error),
      );
      // A multipart left open is aborted by the bucket lifecycle rule.
      await this.videoRepository.delete(video.id);
      throw new StorageUnavailableException();
    }
  }
}

function isErrorNamed(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name;
}

function isPublicIdCollision(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const { code, detail } = error as QueryFailedError & {
    code?: string;
    detail?: unknown;
  };
  return (
    code === PG_UNIQUE_VIOLATION &&
    typeof detail === 'string' &&
    detail.includes('public_id')
  );
}
