import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
import { TITLE_MAX_LENGTH } from '../videos.constants';

/**
 * The accepted MIME types and the size ceiling are enforced by the service,
 * which answers with domain errors (415 and 413) instead of a generic 400.
 */
export class InitiateUploadDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITLE_MAX_LENGTH)
  title: string;

  @IsString()
  @IsNotEmpty()
  mimeType: string;

  @IsInt()
  @Min(1)
  sizeBytes: number;
}
