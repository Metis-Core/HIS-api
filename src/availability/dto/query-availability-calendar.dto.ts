import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDTO } from 'common/pagination';
import { AvailabilityStatus } from 'common/enums/availability-status.enum';
import { Department } from 'common/enums/department.enum';
import { UserRole } from 'common/enums/userRoles.enum';
import { toList, toOptionalBoolean } from 'common/utils/query-list';

export const MAX_CALENDAR_DAYS = 92;

export class QueryAvailabilityCalendarDto extends PaginationQueryDTO {
  @Type(() => Date)
  @IsDate({ message: 'from must be a date and time' })
  from: Date;

  @Type(() => Date)
  @IsDate({ message: 'to must be a date and time' })
  to: Date;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  search?: string;

  @IsOptional()
  @Transform(toList)
  @IsUUID('all', { each: true, message: 'userIds must be user ids' })
  userIds?: string[];

  @IsOptional()
  @Transform(toList)
  @IsEnum(UserRole, { each: true, message: 'roles must be valid roles' })
  roles?: UserRole[];

  @IsOptional()
  @Transform(toList)
  @IsEnum(Department, {
    each: true,
    message: 'departments must be valid departments',
  })
  departments?: Department[];

  @IsOptional()
  @Transform(toList)
  @IsEnum(AvailabilityStatus, {
    each: true,
    message: 'statuses must be available, busy, on_leave or out_of_office',
  })
  statuses?: AvailabilityStatus[];

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  includeInactive?: boolean;
}
