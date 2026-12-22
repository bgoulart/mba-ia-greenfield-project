/** Client used for server-side operations, over the internal endpoint. */
export const S3_CLIENT = Symbol('S3_CLIENT');

/** Client used only to sign URLs handed to external clients. */
export const S3_PUBLIC_CLIENT = Symbol('S3_PUBLIC_CLIENT');

export const LIFECYCLE_RULE_ID = 'abort-incomplete-multipart-uploads';

/** FFmpeg may open several range requests while reading one source. */
export const SOURCE_URL_EXPIRATION_SECONDS = 60 * 60;
