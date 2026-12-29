import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { CatalogueFilterDTO } from 'common/dto/catalogue-filter.dto';
import { toOptionalBoolean } from 'common/utils/query-list';

export class QueryServicesDTO extends CatalogueFilterDTO {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  search?: string;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  isActive?: boolean;
}
