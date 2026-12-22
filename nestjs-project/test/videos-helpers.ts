import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { UsersService } from '../src/users/users.service';
import { Video } from '../src/videos/entities/video.entity';
import { generatePublicId } from '../src/videos/public-id.util';

export interface VideosTestContext {
  app: INestApplication<App>;
  dataSource: DataSource;
  reset: () => Promise<void>;
  createUser: (
    email: string,
  ) => Promise<{ userId: string; channelId: string; token: string }>;
}

export async function createVideosTestContext(
  // Keeps the running video-worker from consuming the jobs of the tests.
  queuePrefix = 'bull-test',
): Promise<VideosTestContext> {
  process.env.QUEUE_PREFIX = queuePrefix;
  // Pre-signed URLs are consumed from inside the Compose network here.
  process.env.STORAGE_PUBLIC_ENDPOINT = process.env.STORAGE_ENDPOINT;

  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app: INestApplication<App> = moduleFixture.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  const dataSource = moduleFixture.get(DataSource);
  const throttlerStorage =
    moduleFixture.get<ThrottlerStorageService>(ThrottlerStorage);

  return {
    app,
    dataSource,
    reset: async () => {
      await cleanAllTables(dataSource);
      throttlerStorage.storage.clear();
    },
    createUser: async (email) => {
      const user = await moduleFixture
        .get(UsersService)
        .createUserWithChannel(email, 'hashed');
      const [channel] = await dataSource.query<{ id: string }[]>(
        'SELECT id FROM channels WHERE user_id = $1',
        [user.id],
      );
      const token = moduleFixture
        .get(JwtService, { strict: false })
        .sign({ sub: user.id, email });
      return { userId: user.id, channelId: channel.id, token };
    },
  };
}

export async function seedVideo(
  { dataSource }: VideosTestContext,
  channelId: string,
  overrides: Partial<Video> = {},
): Promise<Video> {
  return dataSource.getRepository(Video).save({
    public_id: generatePublicId(),
    channel_id: channelId,
    title: 'Seeded video',
    mime_type: 'video/mp4',
    size_bytes: 1024,
    ...overrides,
  });
}
