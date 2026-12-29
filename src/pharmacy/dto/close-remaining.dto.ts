import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CloseRemainingDto {
  @Transform(trim)
  @IsString({ message: 'reason must be text' })
  @IsNotEmpty({ message: "Give the reason the rest won't be given" })
  @MaxLength(255, { message: 'reason must be at most 255 characters' })
  reason: string;
}
