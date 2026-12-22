import { registerAs } from '@nestjs/config';

const MIB = 1024 * 1024;

export default registerAs('storage', () => {
  const endpoint = process.env.STORAGE_ENDPOINT || 'http://rustfs:9000';

  return {
    endpoint,
    // Host embedded in pre-signed URLs; must be reachable by the client.
    publicEndpoint: process.env.STORAGE_PUBLIC_ENDPOINT || endpoint,
    region: process.env.STORAGE_REGION || 'us-east-1',
    bucket: process.env.STORAGE_BUCKET as string,
    accessKey: process.env.STORAGE_ACCESS_KEY as string,
    secretKey: process.env.STORAGE_SECRET_KEY as string,
    forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== 'false',
    partSizeBytes: parseInt(
      process.env.STORAGE_PART_SIZE_BYTES || String(64 * MIB),
      10,
    ),
    partUrlExpirationSeconds: parseInt(
      process.env.STORAGE_PART_URL_EXPIRATION_SECONDS || '43200',
      10,
    ),
    getUrlExpirationSeconds: parseInt(
      process.env.STORAGE_GET_URL_EXPIRATION_SECONDS || '300',
      10,
    ),
    corsAllowedOrigins: (process.env.STORAGE_CORS_ORIGINS || '*')
      .split(',')
      .map((origin) => origin.trim()),
    abortIncompleteUploadDays: parseInt(
      process.env.STORAGE_ABORT_INCOMPLETE_UPLOAD_DAYS || '2',
      10,
    ),
  };
});
