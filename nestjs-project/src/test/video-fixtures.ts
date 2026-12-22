import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/** A small H.264 MP4 with the `moov` atom at the end (FFmpeg's default). */
export function createMp4Fixture(seconds = 2): Buffer {
  const directory = mkdtempSync(join(tmpdir(), 'video-fixture-'));
  const file = join(directory, 'sample.mp4');
  try {
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `testsrc=size=320x240:rate=25:duration=${seconds}`,
      '-pix_fmt',
      'yuv420p',
      file,
    ]);
    return readFileSync(file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
