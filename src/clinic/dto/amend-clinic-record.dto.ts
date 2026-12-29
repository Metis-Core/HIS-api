import { Transform } from 'class-transformer';
import { IsObject, IsString, MaxLength, MinLength } from 'class-validator';
import type { LabResultData } from 'src/lab/results/result-schema.types';

export class AmendClinicRecordDto {
  @IsObject()
  data: LabResultData;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Give a reason for the change' })
  @MinLength(3, { message: 'Give a reason for the change' })
  @MaxLength(255, { message: 'Keep the reason to 255 characters or fewer' })
  reason: string;
}
