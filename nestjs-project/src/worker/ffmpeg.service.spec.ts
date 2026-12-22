import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import { FfmpegError, FfmpegService, thumbnailOffset } from './ffmpeg.service';

jest.mock('child_process', () => ({ spawn: jest.fn() }));

const spawnMock = spawn as unknown as jest.Mock;
const URL = 'http://storage/videos/source?X-Amz-Signature=secret';

function fakeProcess(stdout: string, stderr = '', code = 0): void {
  spawnMock.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    });
    process.nextTick(() => {
      child.stdout.emit('data', Buffer.from(stdout));
      child.stderr.emit('data', Buffer.from(stderr));
      child.emit('close', code, null);
    });
    return child;
  });
}

describe('FfmpegService', () => {
  const service = new FfmpegService({
    ffmpegPath: 'ffmpeg',
    ffprobePath: 'ffprobe',
    timeoutMs: 1000,
  });

  beforeEach(() => spawnMock.mockReset());

  it('should parse the ffprobe output', async () => {
    const output = {
      format: { duration: '12.500000', format_name: 'mov,mp4' },
      streams: [
        { codec_type: 'audio', codec_name: 'aac' },
        { codec_type: 'video', codec_name: 'h264', width: 640, height: 360 },
      ],
    };
    fakeProcess(
      JSON.stringify({
        ...output,
        format: { ...output.format, filename: URL },
      }),
    );

    await expect(service.probe(URL)).resolves.toEqual({
      durationSeconds: 12.5,
      width: 640,
      height: 360,
      videoCodec: 'h264',
      containerFormat: 'mov,mp4',
      metadata: output,
    });
  });

  it('should reject a file without a video stream', async () => {
    fakeProcess(JSON.stringify({ streams: [{ codec_type: 'audio' }] }));

    await expect(service.probe(URL)).rejects.toThrow(FfmpegError);
  });

  it('should turn a non-zero exit into FfmpegError without the URL', async () => {
    fakeProcess('', `${URL}: Invalid data found`, 1);

    await expect(service.probe(URL)).rejects.toThrow(
      'exit code 1: <source>: Invalid data found',
    );
  });

  it('should reject an empty thumbnail', async () => {
    fakeProcess('');

    await expect(service.extractThumbnail(URL, 20)).rejects.toThrow(
      FfmpegError,
    );
  });

  it('should seek to the chosen offset before opening the input', async () => {
    fakeProcess('jpeg');

    await service.extractThumbnail(URL, 120);

    const args = (spawnMock.mock.calls[0] as [string, string[]])[1];
    expect(args[args.indexOf('-ss') + 1]).toBe('12.000');
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
  });

  it.each([
    [null, 1],
    [120, 12],
    [10, 1],
    [5, 1],
    [1, 0.5],
  ])('should pick the offset for a duration of %s', (duration, offset) => {
    expect(thumbnailOffset(duration)).toBeCloseTo(offset);
  });
});
