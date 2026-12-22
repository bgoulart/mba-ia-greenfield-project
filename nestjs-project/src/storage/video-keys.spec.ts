import { videoSourceKey, videoThumbnailKey } from './video-keys';

describe('video-keys', () => {
  const id = '7f9c2ba4-e88f-4b7a-9a3e-2d5f1c0b9a11';

  it('should build the source key from the internal id', () => {
    expect(videoSourceKey(id)).toBe(`videos/${id}/source`);
  });

  it('should build the thumbnail key from the internal id', () => {
    expect(videoThumbnailKey(id)).toBe(`videos/${id}/thumbnail.jpg`);
  });
});
