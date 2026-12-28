import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { RoleGroups } from 'common/access/role-groups';
import { Roles } from 'common/decorators/roles.decorator';
import { formatResponse } from 'common/response-format';
import { QueryPriceListDto } from './dto/query-price-list.dto';
import { UpdatePricingDto } from './dto/update-pricing.dto';
import { PriceListKind } from './enums/price-list-kind.enum';
import { PriceListService } from './price-list.service';

@Controller('price-list')
export class PriceListController {
  constructor(private readonly priceList: PriceListService) {}

  @Get()
  @Roles(RoleGroups.BILLING)
  async search(@Query() query: QueryPriceListDto) {
    return formatResponse(await this.priceList.search(query));
  }

  @Patch(':kind/:id')
  @Roles(RoleGroups.ADMINS)
  async updatePricing(
    @Param('kind', new ParseEnumPipe(PriceListKind)) kind: PriceListKind,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePricingDto,
  ) {
    return formatResponse(await this.priceList.updatePricing(kind, id, dto));
  }
}
