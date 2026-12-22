import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { spawn } from 'child_process';
import ffmpegConfig from '../config/ffmpeg.config';

/**
 * The input is an untrusted upload. Restricting protocols and demuxers stops a
 * disguised playlist from making FFmpeg open local files or other hosts.
 */
const INPUT_RESTRICTIONS = [
  '-protocol_whitelist',
  'http,https,tcp,tls',
  '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm',
];

const THUMBNAIL_POSITION = 0.1;
const SHORT_VIDEO_SECONDS = 10;
const SHORT_VIDEO_OFFSET_SECONDS = 1;
const STDERR_LIMIT = 2000;

export class FfmpegError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FfmpegError';
  }
}

export interface ProbeResult {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  containerFormat: string | null;
  metadata: Record<string, unknown>;
}

interface FfprobeOutput {
  format?: { filename?: string; duration?: string; format_name?: string };
  streams?: {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    disposition?: { attached_pic?: number };
  }[];
}

export function thumbnailOffset(durationSeconds: number | null): number {
  if (durationSeconds === null) return SHORT_VIDEO_OFFSET_SECONDS;
  if (durationSeconds >= SHORT_VIDEO_SECONDS) {
    return durationSeconds * THUMBNAIL_POSITION;
  }
  // Never seek past the end of clips shorter than the fixed offset.
  return Math.min(SHORT_VIDEO_OFFSET_SECONDS, durationSeconds / 2);
}

@Injectable()
export class FfmpegService {
  constructor(
    @Inject(ffmpegConfig.KEY)
    private readonly config: ConfigType<typeof ffmpegConfig>,
  ) {}

  async probe(url: string): Promise<ProbeResult> {
    const stdout = await this.run(this.config.ffprobePath, url, [
      '-v',
      'error',
      ...INPUT_RESTRICTIONS,
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      url,
    ]);
    const output = parseProbeOutput(stdout);
    const video = output.streams?.find(
      (stream) =>
        stream.codec_type === 'video' && !stream.disposition?.attached_pic,
    );
    if (!video) {
      throw new FfmpegError('No video stream found in the file');
    }
    const duration = Number(output.format?.duration);
    // ffprobe echoes the signed URL it read; do not persist it.
    delete output.format?.filename;

    return {
      durationSeconds: Number.isFinite(duration) ? duration : null,
      width: video.width ?? null,
      height: video.height ?? null,
      videoCodec: video.codec_name ?? null,
      containerFormat: output.format?.format_name ?? null,
      metadata: output as Record<string, unknown>,
    };
  }

  /** One JPEG frame, read by seeking over HTTP without downloading the file. */
  async extractThumbnail(
    url: string,
    durationSeconds: number | null,
  ): Promise<Buffer> {
    const image = await this.run(this.config.ffmpegPath, url, [
      '-v',
      'error',
      ...INPUT_RESTRICTIONS,
      '-ss',
      thumbnailOffset(durationSeconds).toFixed(3),
      '-i',
      url,
      '-frames:v',
      '1',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      'pipe:1',
    ]);
    if (image.length === 0) {
      throw new FfmpegError('No frame could be extracted');
    }
    return image;
  }

  private run(binary: string, url: string, args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: this.config.timeoutMs,
        killSignal: 'SIGKILL',
      });
      const stdout: Buffer[] = [];
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-STDERR_LIMIT * 2);
      });
      child.on('error', (error) => reject(new FfmpegError(error.message)));
      child.on('close', (code, signal) => {
        if (code === 0) {
          resolve(Buffer.concat(stdout));
          return;
        }
        // The message is shown to the video owner: never include the URL.
        const detail = stderr
          .replaceAll(url, '<source>')
          .trim()
          .slice(-STDERR_LIMIT);
        const reason = signal ? `killed by ${signal}` : `exit code ${code}`;
        reject(new FfmpegError(`${reason}: ${detail}`));
      });
    });
  }
}

function parseProbeOutput(stdout: Buffer): FfprobeOutput {
  try {
    return JSON.parse(stdout.toString()) as FfprobeOutput;
  } catch {
    throw new FfmpegError('ffprobe returned invalid JSON');
  }
}
