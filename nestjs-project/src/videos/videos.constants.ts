export const PUBLIC_ID = {
  LENGTH: 11,
  ALPHABET: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
} as const;

export const ACCEPTED_VIDEO_MIME_TYPES: readonly string[] = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
];

export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 * 1024 * 1024;

export const TITLE_MAX_LENGTH = 255;

export const PUBLIC_ID_MAX_ATTEMPTS = 5;

/** S3 limit for the number of parts of a multipart upload. */
export const MAX_UPLOAD_PARTS = 10_000;

/** Storage error names that mean the sent parts do not match the upload. */
export const INVALID_PARTS_ERRORS: readonly string[] = [
  'InvalidPart',
  'InvalidPartOrder',
  'EntityTooSmall',
  'NoSuchUpload',
];

export const VIDEO_FILE_EXTENSIONS: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
};

/**
 * Watching takes several requests per page, far above the global limit of 10
 * per minute meant for authentication.
 */
export const PUBLIC_READ_THROTTLE = {
  default: { limit: 300, ttl: 60_000 },
};
