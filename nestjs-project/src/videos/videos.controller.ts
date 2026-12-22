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
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { InitiateUploadResponseDto } from './dto/initiate-upload-response.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { PUBLIC_READ_THROTTLE } from './videos.constants';
import { VideosService } from './videos.service';

@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ): Promise<InitiateUploadResponseDto> {
    return this.videosService.initiateUpload(user.sub, dto);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.ACCEPTED)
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
  async thumbnail(
    @Param('publicId') publicId: string,
    @CurrentUser() user?: JwtPayload,
  ): Promise<{ url: string }> {
    return {
      url: await this.videosService.getThumbnailUrl(publicId, user?.sub),
    };
  }
}
