import {
  GetBucketCorsCommand,
  GetBucketLifecycleConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import storageConfig from '../config/storage.config';
import { S3_CLIENT } from './storage.constants';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';
import { videoSourceKey } from './video-keys';

const BUCKET = 'storage-integration';
const MIN_PART_SIZE = 5 * 1024 * 1024;

describe('StorageService (integration)', () => {
  const originalEnv = { ...process.env };
  let module: TestingModule;
  let service: StorageService;

  beforeAll(async () => {
    process.env.STORAGE_BUCKET = BUCKET;
    // Pre-signed URLs are consumed from inside the Compose network here.
    process.env.STORAGE_PUBLIC_ENDPOINT = process.env.STORAGE_ENDPOINT;

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
    await module.init();
    service = module.get(StorageService);
  }, 30000);

  afterAll(async () => {
    await module.close();
    process.env = originalEnv;
  });

  async function uploadInParts(key: string): Promise<number> {
    const bodies = [Buffer.alloc(MIN_PART_SIZE, 1), Buffer.alloc(1024, 2)];
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    const parts = await Promise.all(
      bodies.map(async (body, index) => {
        const url = await service.presignUploadPart(key, uploadId, index + 1);
        const response = await fetch(url, {
          method: 'PUT',
          body: new Uint8Array(body),
        });
        expect(response.status).toBe(200);
        return {
          partNumber: index + 1,
          etag: response.headers.get('etag') as string,
        };
      }),
    );
    await service.completeMultipartUpload(key, uploadId, parts);
    return bodies.reduce((total, body) => total + body.length, 0);
  }

  describe('uploaded object', () => {
    const key = videoSourceKey(randomUUID());
    let totalSize: number;

    beforeAll(async () => {
      totalSize = await uploadInParts(key);
    }, 30000);

    it('should report the total size of the parts', async () => {
      await expect(service.headObject(key)).resolves.toEqual({
        sizeBytes: totalSize,
        contentType: 'video/mp4',
      });
    });

    it('should answer a Range request with 206', async () => {
      const url = await service.presignGetObject(key);

      const response = await fetch(url, {
        headers: { Range: 'bytes=0-99' },
      });

      expect(response.status).toBe(206);
      expect(response.headers.get('content-range')).toBe(
        `bytes 0-99/${totalSize}`,
      );
    });

    it('should send Content-Disposition attachment for downloads', async () => {
      const url = await service.presignGetObject(key, {
        disposition: 'attachment',
        filename: 'meu vídeo.mp4',
      });

      const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });

      expect(response.headers.get('content-disposition')).toBe(
        "attachment; filename*=UTF-8''meu%20v%C3%ADdeo.mp4",
      );
    });

    it('should allow the worker to read the source URL', async () => {
      const url = await service.presignSourceUrl(key);

      const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });

      expect(response.status).toBe(206);
    });

    it('should refuse an unsigned GET', async () => {
      const response = await fetch(
        `${process.env.STORAGE_ENDPOINT}/${BUCKET}/${key}`,
      );

      expect(response.status).not.toBe(200);
    });
  });

  it('should store an object with its content type', async () => {
    const key = `videos/${randomUUID()}/thumbnail.jpg`;

    await service.putObject(key, Buffer.from('jpeg'), 'image/jpeg');

    await expect(service.headObject(key)).resolves.toEqual({
      sizeBytes: 4,
      contentType: 'image/jpeg',
    });
  });

  it('should discard the upload when aborted', async () => {
    const key = videoSourceKey(randomUUID());
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');

    await service.abortMultipartUpload(key, uploadId);

    await expect(
      service.completeMultipartUpload(key, uploadId, [
        { partNumber: 1, etag: '"missing"' },
      ]),
    ).rejects.toThrow();
  });

  it('should initialize twice leaving one lifecycle rule and CORS', async () => {
    await service.onModuleInit();

    const client = module.get<S3Client>(S3_CLIENT);
    const lifecycle = await client.send(
      new GetBucketLifecycleConfigurationCommand({ Bucket: BUCKET }),
    );
    const cors = await client.send(
      new GetBucketCorsCommand({ Bucket: BUCKET }),
    );

    expect(lifecycle.Rules).toHaveLength(1);
    expect(
      lifecycle.Rules?.[0].AbortIncompleteMultipartUpload?.DaysAfterInitiation,
    ).toBe(2);
    expect(cors.CORSRules?.[0].ExposeHeaders).toContain('ETag');
  });
});
