import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDTO } from 'common/pagination';
import { toOptionalBoolean } from 'common/utils/query-list';

export class QueryAdmissionsDTO extends PaginationQueryDTO {
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @IsOptional()
  @IsUUID()
  visitId?: string;

  /** true = discharged stays only, false = patients still in the ward. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  discharged?: boolean;
}
