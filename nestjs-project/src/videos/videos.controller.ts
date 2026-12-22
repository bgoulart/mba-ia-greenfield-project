import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Redirect,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { InitiateUploadResponseDto } from './dto/initiate-upload-response.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { PUBLIC_READ_THROTTLE } from './videos.constants';
import { VideosService } from './videos.service';

const errorResponse = (status: number, description: string) =>
  ApiResponse({
    status,
    description,
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  });

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates a draft video and returns the pre-signed URLs to PUT each part straight to the storage.',
  })
  @ApiBody({ type: InitiateUploadDto })
  @ApiResponse({
    status: 201,
    description: 'Draft created',
    type: InitiateUploadResponseDto,
  })
  @errorResponse(400, 'VALIDATION_ERROR')
  @errorResponse(401, 'Missing or invalid token')
  @errorResponse(413, 'VIDEO_TOO_LARGE')
  @errorResponse(415, 'UNSUPPORTED_VIDEO_TYPE')
  @errorResponse(500, 'PUBLIC_ID_GENERATION_FAILED')
  @errorResponse(503, 'STORAGE_UNAVAILABLE')
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ): Promise<InitiateUploadResponseDto> {
    return this.videosService.initiateUpload(user.sub, dto);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete a video upload',
    description:
      'Closes the multipart upload and queues the video for processing.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: CompleteUploadDto })
  @ApiResponse({
    status: 202,
    description: 'Processing queued',
    type: CompleteUploadResponseDto,
  })
  @errorResponse(400, 'VALIDATION_ERROR')
  @errorResponse(401, 'Missing or invalid token')
  @errorResponse(403, 'VIDEO_ACCESS_DENIED')
  @errorResponse(404, 'VIDEO_NOT_FOUND')
  @errorResponse(409, 'INVALID_UPLOAD_STATE')
  @errorResponse(422, 'INCOMPLETE_UPLOAD')
  @errorResponse(503, 'STORAGE_UNAVAILABLE')
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<CompleteUploadResponseDto> {
    return this.videosService.completeUpload(user.sub, id, dto);
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle(PUBLIC_READ_THROTTLE)
  @Get(':publicId')
  @ApiOperation({
    summary: 'Get video details',
    description:
      'Details and processing status. Anyone sees ready videos; the owner sees any status.',
  })
  @ApiParam({ name: 'publicId', example: 'aB3dE5gH7jK' })
  @ApiResponse({ status: 200, type: VideoResponseDto })
  @errorResponse(404, 'VIDEO_NOT_FOUND')
  async findOne(
    @Param('publicId') publicId: string,
    @CurrentUser() user?: JwtPayload,
  ): Promise<VideoResponseDto> {
    const video = await this.videosService.findVisibleByPublicId(
      publicId,
      user?.sub,
    );
    return VideoResponseDto.fromEntity(video);
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle(PUBLIC_READ_THROTTLE)
  @Get(':publicId/stream')
  @Redirect(undefined, HttpStatus.FOUND)
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a short-lived pre-signed URL of the storage, which serves Range requests.',
  })
  @ApiParam({ name: 'publicId', example: 'aB3dE5gH7jK' })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the storage',
    headers: { Location: { schema: { type: 'string', format: 'uri' } } },
  })
  @errorResponse(404, 'VIDEO_NOT_FOUND')
  @errorResponse(409, 'VIDEO_NOT_READY (owner only)')
  async stream(
    @Param('publicId') publicId: string,
    @CurrentUser() user?: JwtPayload,
  ): Promise<{ url: string }> {
    return {
      url: await this.videosService.getStreamUrl(publicId, user?.sub),
    };
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle(PUBLIC_READ_THROTTLE)
  @Get(':publicId/download')
  @Redirect(undefined, HttpStatus.FOUND)
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a short-lived pre-signed URL of the storage, which serves Range requests.',
  })
  @ApiParam({ name: 'publicId', example: 'aB3dE5gH7jK' })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the storage',
    headers: { Location: { schema: { type: 'string', format: 'uri' } } },
  })
  @errorResponse(404, 'VIDEO_NOT_FOUND')
  @errorResponse(409, 'VIDEO_NOT_READY (owner only)')
  async download(
    @Param('publicId') publicId: string,
    @CurrentUser() user?: JwtPayload,
  ): Promise<{ url: string }> {
    return {
      url: await this.videosService.getDownloadUrl(publicId, user?.sub),
    };
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle(PUBLIC_READ_THROTTLE)
  @Get(':publicId/thumbnail')
  @Redirect(undefined, HttpStatus.FOUND)
  @ApiOperation({
    summary: 'Get the thumbnail',
    description:
      'Redirects to a short-lived pre-signed URL of the storage, which serves Range requests.',
  })
  @ApiParam({ name: 'publicId', example: 'aB3dE5gH7jK' })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the storage',
    headers: { Location: { schema: { type: 'string', format: 'uri' } } },
  })
  @errorResponse(404, 'VIDEO_NOT_FOUND')
  @errorResponse(409, 'VIDEO_NOT_READY (owner only)')
  async thumbnail(
    @Param('publicId') publicId: string,
    @CurrentUser() user?: JwtPayload,
  ): Promise<{ url: string }> {
    return {
      url: await this.videosService.getThumbnailUrl(publicId, user?.sub),
    };
  }
}
