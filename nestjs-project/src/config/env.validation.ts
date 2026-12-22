import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  DB_HOST: Joi.string().default('localhost'),
  DB_PORT: Joi.number().default(5432),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  JWT_SECRET: Joi.string().required(),
  JWT_REFRESH_SECRET: Joi.string().required(),
  JWT_ACCESS_EXPIRATION: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRATION: Joi.string().default('7d'),
  CONFIRMATION_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  PASSWORD_RESET_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  APP_URL: Joi.string().uri().default('http://localhost:3000'),
  MAIL_HOST: Joi.string().default('mailpit'),
  MAIL_PORT: Joi.number().default(1025),
  MAIL_FROM: Joi.string().default('"StreamTube" <noreply@streamtube.com>'),
  STORAGE_ENDPOINT: Joi.string().uri().required(),
  STORAGE_PUBLIC_ENDPOINT: Joi.string().uri(),
  STORAGE_REGION: Joi.string().default('us-east-1'),
  STORAGE_BUCKET: Joi.string().required(),
  STORAGE_ACCESS_KEY: Joi.string().required(),
  STORAGE_SECRET_KEY: Joi.string().required(),
  STORAGE_FORCE_PATH_STYLE: Joi.string().valid('true', 'false').default('true'),
  // S3 multipart requires parts of at least 5 MiB.
  STORAGE_PART_SIZE_BYTES: Joi.number()
    .integer()
    .min(5 * 1024 * 1024)
    .default(64 * 1024 * 1024),
  STORAGE_PART_URL_EXPIRATION_SECONDS: Joi.number().integer().default(43200),
  STORAGE_GET_URL_EXPIRATION_SECONDS: Joi.number().integer().default(300),
  STORAGE_CORS_ORIGINS: Joi.string().default('*'),
  STORAGE_ABORT_INCOMPLETE_UPLOAD_DAYS: Joi.number()
    .integer()
    .min(1)
    .default(2),
  REDIS_HOST: Joi.string().required(),
  REDIS_PORT: Joi.number().port().default(6379),
  QUEUE_PREFIX: Joi.string().default('bull'),
  QUEUE_ATTEMPTS: Joi.number().integer().min(1).default(3),
  QUEUE_BACKOFF_DELAY_MS: Joi.number().integer().default(5000),
  FFMPEG_PATH: Joi.string().default('ffmpeg'),
  FFPROBE_PATH: Joi.string().default('ffprobe'),
  FFMPEG_TIMEOUT_MS: Joi.number().integer().min(1000).default(120000),
  SWAGGER_ENABLED: Joi.string().valid('true', 'false').default('false'),
});
