import { registerAs } from '@nestjs/config';

export default registerAs('ffmpeg', () => ({
  ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
  ffprobePath: process.env.FFPROBE_PATH || 'ffprobe',
  timeoutMs: parseInt(process.env.FFMPEG_TIMEOUT_MS || '120000', 10),
}));
