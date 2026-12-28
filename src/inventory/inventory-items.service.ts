import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BaseCrudService } from 'common/services/crud.service';
import { IPagination } from 'common/response-format';
import { normalizeCode } from 'common/utils/identifiers';
import { containsPattern } from 'common/utils/like-pattern';
import { CreateInventoryItemDto } from './dto/create-inventory-item.dto';
import { QueryInventoryItemsDto } from './dto/query-inventory-items.dto';
import { UpdateInventoryItemDto } from './dto/update-inventory-item.dto';
import { InventoryItem } from './entities/inventory-item.entity';
import { paginate } from 'common/pagination';
import {
  assertItemInScope,
  FULL_INVENTORY_SCOPE,
  InventoryScope,
  scopeItems,
} from './inventory-scope.policy';

const DUPLICATE_SKU = 'An inventory item with this SKU already exists';

@Injectable()
export class InventoryItemsService extends BaseCrudService<InventoryItem> {
  constructor(
    @InjectRepository(InventoryItem)
    private readonly itemsRepository: Repository<InventoryItem>,
  ) {
    super(itemsRepository);
  }

  override async create(dto: CreateInventoryItemDto): Promise<InventoryItem> {
    const sku = normalizeCode(dto.sku);
    await this.assertUnique({ sku }, DUPLICATE_SKU);
    return super.create({ ...dto, sku });
  }

  async findVisible(id: string, scope: InventoryScope): Promise<InventoryItem> {
    const item = await this.findOne(id);
    assertItemInScope(scope, item);
    return item;
  }

  search(
    query: QueryInventoryItemsDto,
    scope: InventoryScope = FULL_INVENTORY_SCOPE,
  ): Promise<IPagination<InventoryItem>> {
    const sortOrder = query.sortOrder ?? 'ASC';

    const qb = this.itemsRepository.createQueryBuilder('item');
    scopeItems(qb, 'item', scope);
    if (query.type) qb.andWhere('item.type = :type', { type: query.type });
    if (query.isActive !== undefined)
      qb.andWhere('item.isActive = :isActive', { isActive: query.isActive });
    if (query.search?.trim()) {
      qb.andWhere('(item.name ILIKE :term OR item.sku ILIKE :term)', {
        term: containsPattern(query.search.trim()),
      });
    }
    return paginate(
      qb.orderBy('item.name', sortOrder).addOrderBy('item.id', sortOrder),
      query,
    );
  }

  override async update(
    id: string,
    dto: UpdateInventoryItemDto,
  ): Promise<InventoryItem> {
    if (!dto.sku) return super.update(id, dto);
    const sku = normalizeCode(dto.sku);
    await this.assertUnique({ sku }, DUPLICATE_SKU, id);
    return super.update(id, { ...dto, sku });
  }
}
