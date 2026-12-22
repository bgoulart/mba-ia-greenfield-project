import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { StorageService } from '../storage/storage.service';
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
import { VideosService } from './videos.service';

const PART_SIZE = 64 * 1024 * 1024;
const TEN_GIB = 10 * 1024 * 1024 * 1024;

function uniqueViolation(): QueryFailedError {
  return Object.assign(new QueryFailedError('INSERT', [], new Error()), {
    code: '23505',
    detail: 'Key (public_id)=(abc) already exists.',
  });
}

describe('VideosService', () => {
  const repository = {
    create: jest.fn((data: Partial<Video>) => data),
    save: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    findOne: jest.fn(),
  };
  const queue = { add: jest.fn() };
  const channels = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    completeMultipartUpload: jest.fn(),
    headObject: jest.fn(),
    presignGetObject: jest.fn(),
  };
  let service: VideosService;

  beforeEach(() => {
    jest.resetAllMocks();
    repository.create.mockImplementation((data: Partial<Video>) => data);
    repository.save.mockImplementation((data: Partial<Video>) =>
      Promise.resolve({ ...data, id: 'video-id' }),
    );
    channels.findByUserId.mockResolvedValue({ id: 'channel-id' });
    storage.createMultipartUpload.mockResolvedValue('upload-id');
    storage.presignUploadPart.mockImplementation(
      (_key: string, _uploadId: string, partNumber: number) =>
        Promise.resolve(`url-${partNumber}`),
    );
    service = new VideosService(
      repository as unknown as Repository<Video>,
      channels as unknown as ChannelsService,
      storage as unknown as StorageService,
      { partSizeBytes: PART_SIZE } as never,
      queue as never,
      { attempts: 3, backoffDelayMs: 5000 } as never,
    );
  });

  describe('initiateUpload', () => {
    const dto = { title: 'My video', mimeType: 'video/mp4', sizeBytes: 1 };

    it('should reject an unsupported MIME type', async () => {
      await expect(
        service.initiateUpload('user-id', { ...dto, mimeType: 'video/avi' }),
      ).rejects.toThrow(UnsupportedVideoTypeException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should reject a size above 10 GiB', async () => {
      await expect(
        service.initiateUpload('user-id', { ...dto, sizeBytes: TEN_GIB + 1 }),
      ).rejects.toThrow(VideoTooLargeException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it.each([
      [1, 1],
      [PART_SIZE, 1],
      [PART_SIZE + 1, 2],
      [TEN_GIB, 160],
    ])('should split %i bytes into %i parts', async (sizeBytes, count) => {
      const result = await service.initiateUpload('user-id', {
        ...dto,
        sizeBytes,
      });

      expect(result.parts).toHaveLength(count);
      expect(result.parts.map((part) => part.partNumber)).toEqual(
        Array.from({ length: count }, (_, index) => index + 1),
      );
    });

    it('should save the draft and the upload id', async () => {
      const result = await service.initiateUpload('user-id', dto);

      expect(result).toMatchObject({
        id: 'video-id',
        status: VideoStatus.DRAFT,
        partSize: PART_SIZE,
      });
      expect(repository.update).toHaveBeenCalledWith('video-id', {
        upload_id: 'upload-id',
      });
    });

    it('should retry with a new public_id on collision', async () => {
      repository.save.mockRejectedValueOnce(uniqueViolation());

      await service.initiateUpload('user-id', dto);

      expect(repository.save).toHaveBeenCalledTimes(2);
      const [first, second] = repository.create.mock.calls;
      expect(first[0].public_id).not.toBe(second[0].public_id);
    });

    it('should give up after 5 collisions', async () => {
      repository.save.mockRejectedValue(uniqueViolation());

      await expect(service.initiateUpload('user-id', dto)).rejects.toThrow(
        PublicIdGenerationFailedException,
      );
      expect(repository.save).toHaveBeenCalledTimes(5);
    });

    it('should delete the draft when the storage fails', async () => {
      storage.createMultipartUpload.mockRejectedValue(new Error('down'));

      await expect(service.initiateUpload('user-id', dto)).rejects.toThrow(
        StorageUnavailableException,
      );
      expect(repository.delete).toHaveBeenCalledWith('video-id');
    });
  });

  describe('completeUpload', () => {
    const dto = { parts: [{ partNumber: 1, etag: '"etag"' }] };
    const draft = {
      id: 'video-id',
      public_id: 'public-id',
      status: VideoStatus.DRAFT,
      upload_id: 'upload-id',
      size_bytes: 100,
      channel: { user_id: 'owner-id' },
    };
    const complete = (userId = 'owner-id') =>
      service.completeUpload(userId, 'video-id', dto);
    const noSuchUpload = () =>
      Object.assign(new Error('gone'), { name: 'NoSuchUpload' });

    beforeEach(() => {
      repository.findOne.mockResolvedValue({ ...draft });
      storage.headObject.mockResolvedValue({ sizeBytes: 100 });
    });

    it('should reject an unknown video', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(complete()).rejects.toThrow(VideoNotFoundException);
    });

    it('should reject a user who does not own the video', async () => {
      await expect(complete('other-id')).rejects.toThrow(
        VideoAccessDeniedException,
      );
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('should reject a video that is not a draft', async () => {
      repository.findOne.mockResolvedValue({
        ...draft,
        status: VideoStatus.PROCESSING,
      });

      await expect(complete()).rejects.toThrow(InvalidUploadStateException);
    });

    it('should reject a size different from the declared one', async () => {
      storage.headObject.mockResolvedValue({ sizeBytes: 99 });

      await expect(complete()).rejects.toThrow(IncompleteUploadException);
      expect(repository.update).not.toHaveBeenCalled();
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('should move to processing and enqueue with jobId = videoId', async () => {
      await expect(complete()).resolves.toMatchObject({
        status: VideoStatus.PROCESSING,
      });
      expect(repository.update).toHaveBeenCalledWith('video-id', {
        status: VideoStatus.PROCESSING,
        size_bytes: 100,
        upload_id: null,
      });
      expect(queue.add).toHaveBeenCalledWith(
        'video.process',
        { videoId: 'video-id' },
        {
          jobId: 'video-id',
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        },
      );
    });

    it('should report parts that do not match', async () => {
      storage.completeMultipartUpload.mockRejectedValue(
        Object.assign(new Error('bad part'), { name: 'InvalidPart' }),
      );

      await expect(complete()).rejects.toThrow(IncompleteUploadException);
    });

    it('should accept an upload that was already assembled', async () => {
      storage.completeMultipartUpload.mockRejectedValue(noSuchUpload());

      await expect(complete()).resolves.toMatchObject({
        status: VideoStatus.PROCESSING,
      });
    });

    it('should reject a missing upload with no assembled object', async () => {
      storage.completeMultipartUpload.mockRejectedValue(noSuchUpload());
      storage.headObject.mockRejectedValue(new Error('NotFound'));

      await expect(complete()).rejects.toThrow(IncompleteUploadException);
    });

    it('should return to draft when enqueueing fails', async () => {
      queue.add.mockRejectedValue(new Error('redis down'));

      await expect(complete()).rejects.toThrow(StorageUnavailableException);
      expect(repository.update).toHaveBeenLastCalledWith('video-id', {
        status: VideoStatus.DRAFT,
        upload_id: 'upload-id',
      });
    });
  });

  describe('access rules', () => {
    const videoWith = (status: VideoStatus) => ({
      id: 'video-id',
      status,
      title: 'My video',
      mime_type: 'video/quicktime',
      channel: { user_id: 'owner-id' },
    });
    const viewers = [undefined, 'other-id', 'owner-id'];

    it.each(viewers)('should resolve a ready video for %s', async (viewer) => {
      repository.findOne.mockResolvedValue(videoWith(VideoStatus.READY));

      await expect(
        service.findByPublicIdForViewer('public-id', viewer),
      ).resolves.toMatchObject({ id: 'video-id' });
    });

    const unready = [
      VideoStatus.DRAFT,
      VideoStatus.PROCESSING,
      VideoStatus.ERROR,
    ];

    it.each(unready)('should hide a %s video from others', async (status) => {
      repository.findOne.mockResolvedValue(videoWith(status));

      for (const viewer of [undefined, 'other-id']) {
        await expect(
          service.findByPublicIdForViewer('public-id', viewer),
        ).rejects.toThrow(VideoNotFoundException);
      }
    });

    it.each(unready)('should tell the owner it is %s', async (status) => {
      repository.findOne.mockResolvedValue(videoWith(status));

      const promise = service.findByPublicIdForViewer('public-id', 'owner-id');

      await expect(promise).rejects.toThrow(VideoNotReadyException);
      await expect(promise).rejects.toThrow(status);
    });

    it.each(viewers)('should not find an unknown id for %s', async (viewer) => {
      repository.findOne.mockResolvedValue(null);

      await expect(
        service.findByPublicIdForViewer('missing', viewer),
      ).rejects.toThrow(VideoNotFoundException);
    });

    it.each(unready)(
      'should show details of a %s video to the owner',
      async (status) => {
        repository.findOne.mockResolvedValue(videoWith(status));

        await expect(
          service.findVisibleByPublicId('public-id', 'owner-id'),
        ).resolves.toMatchObject({ status });
        await expect(
          service.findVisibleByPublicId('public-id', 'other-id'),
        ).rejects.toThrow(VideoNotFoundException);
      },
    );

    it('should sign the download as an attachment named after it', async () => {
      repository.findOne.mockResolvedValue(videoWith(VideoStatus.READY));

      await service.getDownloadUrl('public-id');

      expect(storage.presignGetObject).toHaveBeenCalledWith(
        'videos/video-id/source',
        { disposition: 'attachment', filename: 'My video.mov' },
      );
    });

    it('should sign the thumbnail key', async () => {
      repository.findOne.mockResolvedValue(videoWith(VideoStatus.READY));

      await service.getThumbnailUrl('public-id');

      expect(storage.presignGetObject).toHaveBeenCalledWith(
        'videos/video-id/thumbnail.jpg',
      );
    });
  });
});
