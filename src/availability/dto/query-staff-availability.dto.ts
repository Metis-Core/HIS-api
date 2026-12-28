import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { BaseFilterDTO } from 'common/dto/filter.dto';
import { UserRole } from 'common/enums/userRoles.enum';
import { toOptionalBoolean } from 'common/utils/query-list';

export class QueryStaffAvailabilityDto extends BaseFilterDTO {
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  search?: string;

  /** Administrators only: also list accounts that are not active yet or are suspended. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  includeInactive?: boolean;
}
