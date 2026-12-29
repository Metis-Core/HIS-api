import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { paginate } from 'common/pagination';
import { IPagination } from 'common/response-format';
import { BaseCrudService } from 'common/services/crud.service';
import { normalizeCode } from 'common/utils/identifiers';
import { containsPattern } from 'common/utils/like-pattern';
import {
  assertMinimumWithinPrice,
  assertUpdatedMinimum,
} from 'common/utils/minimum-price';
import { assertValidSchema } from 'src/lab/results/validate-schema';
import {
  CreateProcedureTestDto,
  UpdateProcedureTestDto,
} from './dto/procedure-test.dto';
import { QueryProcedureTestsDto } from './dto/query-procedure-tests.dto';
import { ProcedureTest } from './entities/procedure-test.entity';

const DUPLICATE_CODE = 'A test with this code already exists';

@Injectable()
export class ProcedureTestsService extends BaseCrudService<ProcedureTest> {
  constructor(
    @InjectRepository(ProcedureTest)
    private readonly tests: Repository<ProcedureTest>,
  ) {
    super(tests);
  }

  override async create(dto: CreateProcedureTestDto): Promise<ProcedureTest> {
    assertValidSchema(dto.resultSchema);
    assertMinimumWithinPrice(dto.price, dto.minPrice);
    const code = normalizeCode(dto.code);
    await this.assertUnique({ code }, DUPLICATE_CODE);
    return super.create({ ...dto, code });
  }

  async edit(id: string, dto: UpdateProcedureTestDto): Promise<ProcedureTest> {
    assertValidSchema(dto.resultSchema);
    const current = await this.findOne(id);
    assertUpdatedMinimum(
      { price: current.price, minimum: current.minPrice },
      { price: dto.price, minimum: dto.minPrice },
    );
    if (!dto.code) return super.update(id, dto);
    const code = normalizeCode(dto.code);
    await this.assertUnique({ code }, DUPLICATE_CODE, id);
    return super.update(id, { ...dto, code });
  }

  search(query: QueryProcedureTestsDto): Promise<IPagination<ProcedureTest>> {
    const sortOrder = query.sortOrder ?? 'ASC';
    const qb = this.tests.createQueryBuilder('test');
    if (query.kind) qb.andWhere('test.kind = :kind', { kind: query.kind });
    if (query.category) {
      qb.andWhere('test.category = :category', { category: query.category });
    }
    if (query.isActive !== undefined) {
      qb.andWhere('test.isActive = :isActive', { isActive: query.isActive });
    }
    if (query.search?.trim()) {
      qb.andWhere(
        '(test.name ILIKE :term OR test.code ILIKE :term OR test.abbreviation ILIKE :term)',
        { term: containsPattern(query.search.trim()) },
      );
    }
    return paginate(
      qb.orderBy('test.name', sortOrder).addOrderBy('test.id', sortOrder),
      query,
    );
  }
}
