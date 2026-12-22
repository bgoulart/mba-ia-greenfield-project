import { envValidationSchema } from './env.validation';
import queueConfig from './queue.config';
import storageConfig from './storage.config';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  STORAGE_ENDPOINT: 'http://rustfs:9000',
  STORAGE_BUCKET: 'videos',
  STORAGE_ACCESS_KEY: 'access',
  STORAGE_SECRET_KEY: 'secret-key',
  REDIS_HOST: 'redis',
};

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const result = validate({});
    expect(result.error).toBeUndefined();
    expect((result.value as { SWAGGER_ENABLED: string }).SWAGGER_ENABLED).toBe(
      'false',
    );
  });
});

describe('envValidationSchema — storage and queue', () => {
  it.each([
    'STORAGE_ENDPOINT',
    'STORAGE_BUCKET',
    'STORAGE_ACCESS_KEY',
    'STORAGE_SECRET_KEY',
    'REDIS_HOST',
  ])('should reject when %s is missing', (name) => {
    const env: Record<string, string> = { ...requiredEnv };
    delete env[name];

    const { error } = envValidationSchema.validate(env, {
      allowUnknown: true,
      abortEarly: false,
    });

    expect(error?.message).toContain(name);
  });

  it('should apply the optional storage and queue defaults', () => {
    const result = validate({});

    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({
      STORAGE_PART_SIZE_BYTES: 64 * 1024 * 1024,
      STORAGE_PART_URL_EXPIRATION_SECONDS: 43200,
      STORAGE_GET_URL_EXPIRATION_SECONDS: 300,
      STORAGE_ABORT_INCOMPLETE_UPLOAD_DAYS: 2,
      REDIS_PORT: 6379,
      QUEUE_ATTEMPTS: 3,
      QUEUE_BACKOFF_DELAY_MS: 5000,
    });
  });
});

describe('storage and queue config defaults', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {};
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('should expose the storage defaults without optional variables', () => {
    expect(storageConfig()).toMatchObject({
      partSizeBytes: 64 * 1024 * 1024,
      partUrlExpirationSeconds: 43200,
      getUrlExpirationSeconds: 300,
      abortIncompleteUploadDays: 2,
      forcePathStyle: true,
    });
  });

  it('should expose the queue retry defaults', () => {
    expect(queueConfig()).toMatchObject({ attempts: 3, backoffDelayMs: 5000 });
  });
});
