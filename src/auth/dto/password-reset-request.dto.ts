import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PasswordResetRequestDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter your username or email' })
  @MaxLength(254)
  identifier: string;
}
