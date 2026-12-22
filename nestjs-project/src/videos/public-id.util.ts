import { randomInt } from 'crypto';
import { PUBLIC_ID } from './videos.constants';

/** Random base62 identifier used in the public video URL. */
export function generatePublicId(): string {
  // randomInt is cryptographically secure and free of modulo bias.
  return Array.from(
    { length: PUBLIC_ID.LENGTH },
    () => PUBLIC_ID.ALPHABET[randomInt(PUBLIC_ID.ALPHABET.length)],
  ).join('');
}
