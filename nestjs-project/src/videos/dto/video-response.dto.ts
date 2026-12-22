import { ApiProperty } from '@nestjs/swagger';
import { Video, VideoStatus } from '../entities/video.entity';

export class VideoResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'aB3dE5gH7jK' })
  publicId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: VideoStatus })
  status: VideoStatus;

  @ApiProperty({ type: String, nullable: true })
  failureReason: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 12.345 })
  durationSeconds: number | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'h264' })
  videoCodec: string | null;

  @ApiProperty({ type: String, nullable: true })
  containerFormat: string | null;

  @ApiProperty({ type: 'integer' })
  sizeBytes: number;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  /** Internal fields (upload id, raw ffprobe output) are never exposed. */
  static fromEntity(video: Video): VideoResponseDto {
    return {
      id: video.id,
      publicId: video.public_id,
      title: video.title,
      status: video.status,
      failureReason: video.failure_reason,
      durationSeconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      videoCodec: video.video_codec,
      containerFormat: video.container_format,
      sizeBytes: video.size_bytes,
      createdAt: video.created_at.toISOString(),
    };
  }
}
