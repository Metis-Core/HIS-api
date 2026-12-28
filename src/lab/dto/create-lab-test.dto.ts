import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { LabSampleType } from '../enums/lab-sample-type.enum';
import { LabTestCategory } from '../enums/lab-test-category.enum';
import { LabResultSchemaDTO } from './lab-result-schema.dto';

export class CreateLabTestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  @Matches(/^[A-Z0-9_-]+$/)
  code: string;

  @IsOptional()
  @IsString({ message: 'abbreviation must be text' })
  @MaxLength(64, { message: 'abbreviation must be at most 64 characters' })
  abbreviation?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsEnum(LabTestCategory)
  category: LabTestCategory;

  @IsEnum(LabSampleType)
  sampleType: LabSampleType;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  unit?: string;

  @IsInt()
  @Min(0)
  price: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minPrice?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(720)
  turnaroundHours?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => LabResultSchemaDTO)
  resultSchema?: LabResultSchemaDTO;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
