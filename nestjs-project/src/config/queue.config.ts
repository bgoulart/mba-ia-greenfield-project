import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  attempts: parseInt(process.env.QUEUE_ATTEMPTS || '3', 10),
  backoffDelayMs: parseInt(process.env.QUEUE_BACKOFF_DELAY_MS || '5000', 10),
}));
