import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { VIDEO_PROCESSING_QUEUE } from '../videos/queue/video-queue.constants';
import { VideoProcessingProcessor } from './video-processing.processor';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  // No HTTP server: the process only consumes the queue.
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // On SIGTERM the BullMQ worker finishes the job in progress before closing.
  app.enableShutdownHooks();

  await app.get(VideoProcessingProcessor).worker.waitUntilReady();
  new Logger('VideoWorker').log(
    `Connected to Redis, listening on queue "${VIDEO_PROCESSING_QUEUE}"`,
  );
}
void bootstrap();
