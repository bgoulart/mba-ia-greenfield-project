import { DomainException } from '../../common/exceptions/domain.exception';

export class VideoTooLargeException extends DomainException {
  constructor() {
    super('VIDEO_TOO_LARGE', 413, 'Video exceeds the maximum size of 10 GiB');
  }
}

export class UnsupportedVideoTypeException extends DomainException {
  constructor() {
    super('UNSUPPORTED_VIDEO_TYPE', 415, 'Video type is not supported');
  }
}

export class PublicIdGenerationFailedException extends DomainException {
  constructor() {
    super(
      'PUBLIC_ID_GENERATION_FAILED',
      500,
      'Could not generate a unique video identifier',
    );
  }
}

export class StorageUnavailableException extends DomainException {
  constructor() {
    super('STORAGE_UNAVAILABLE', 503, 'Storage is temporarily unavailable');
  }
}

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

export class VideoAccessDeniedException extends DomainException {
  constructor() {
    super('VIDEO_ACCESS_DENIED', 403, 'Video belongs to another channel');
  }
}

export class InvalidUploadStateException extends DomainException {
  constructor() {
    super(
      'INVALID_UPLOAD_STATE',
      409,
      'Video upload is not awaiting completion',
    );
  }
}

export class IncompleteUploadException extends DomainException {
  constructor() {
    super(
      'INCOMPLETE_UPLOAD',
      422,
      'Uploaded parts do not match the declared video',
    );
  }
}

export class VideoNotReadyException extends DomainException {
  constructor(status: string) {
    super('VIDEO_NOT_READY', 409, `Video is not ready (status: ${status})`);
  }
}
