import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { paginate } from 'common/pagination';
import { IPagination } from 'common/response-format';
import { containsPattern } from 'common/utils/like-pattern';
import { LabTestsService } from 'src/lab/lab-tests.service';
import { ProcedureTestsService } from 'src/orders/procedure-tests.service';
import { ServicesService } from 'src/services/services.service';
import { QueryPriceListDto } from './dto/query-price-list.dto';
import { UpdatePricingDto } from './dto/update-pricing.dto';
import { PriceListItem } from './entities/price-list-item.entity';
import { PriceListKind } from './enums/price-list-kind.enum';

@Injectable()
export class PriceListService {
  constructor(
    @InjectRepository(PriceListItem)
    private readonly items: Repository<PriceListItem>,
    private readonly services: ServicesService,
    private readonly labTests: LabTestsService,
    private readonly procedureTests: ProcedureTestsService,
  ) {}

  search(query: QueryPriceListDto): Promise<IPagination<PriceListItem>> {
    const sortOrder = query.sortOrder ?? 'ASC';
    const qb = this.items.createQueryBuilder('item');
    if (query.kind) qb.andWhere('item.kind = :kind', { kind: query.kind });
    if (query.category) {
      qb.andWhere('item.category = :category', { category: query.category });
    }
    if (query.isActive !== undefined) {
      qb.andWhere('item.isActive = :isActive', { isActive: query.isActive });
    }
    if (query.search?.trim()) {
      qb.andWhere(
        '(item.name ILIKE :term OR item.code ILIKE :term OR item.abbreviation ILIKE :term)',
        { term: containsPattern(query.search.trim()) },
      );
    }
    return paginate(
      qb.orderBy('item.name', sortOrder).addOrderBy('item.id', sortOrder),
      query,
    );
  }

  async updatePricing(
    kind: PriceListKind,
    id: string,
    dto: UpdatePricingDto,
  ): Promise<PriceListItem> {
    await this.findItem(kind, id);
    if (kind === PriceListKind.SERVICE) {
      await this.services.update(id, { fee: dto.price, minFee: dto.minPrice });
    } else if (kind === PriceListKind.LAB) {
      await this.labTests.update(id, dto);
    } else {
      await this.procedureTests.edit(id, dto);
    }
    return this.findItem(kind, id);
  }

  private async findItem(kind: PriceListKind, id: string) {
    const item = await this.items.findOneBy({ id, kind });
    if (!item) throw new NotFoundException('Price list item not found');
    return item;
  }
}
