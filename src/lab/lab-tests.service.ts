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
import { CreateLabTestDto } from './dto/create-lab-test.dto';
import { QueryLabTestsDto } from './dto/query-lab-tests.dto';
import { UpdateLabTestDto } from './dto/update-lab-test.dto';
import { LabTest } from './entities/lab-test.entity';
import { assertValidSchema } from './results/validate-schema';

const DUPLICATE_CODE = 'A lab test with this code already exists';

@Injectable()
export class LabTestsService extends BaseCrudService<LabTest> {
  constructor(
    @InjectRepository(LabTest)
    private readonly labTestsRepository: Repository<LabTest>,
  ) {
    super(labTestsRepository);
  }

  override async create(dto: CreateLabTestDto): Promise<LabTest> {
    assertValidSchema(dto.resultSchema);
    assertMinimumWithinPrice(dto.price, dto.minPrice);
    const code = normalizeCode(dto.code);
    await this.assertUnique({ code }, DUPLICATE_CODE);
    return super.create({ ...dto, code });
  }

  search(query: QueryLabTestsDto): Promise<IPagination<LabTest>> {
    const sortOrder = query.sortOrder ?? 'ASC';
    const qb = this.labTestsRepository.createQueryBuilder('test');
    if (query.category) {
      qb.andWhere('test.category = :category', { category: query.category });
    }
    if (query.sampleType) {
      qb.andWhere('test.sampleType = :sampleType', {
        sampleType: query.sampleType,
      });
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

  override async update(id: string, dto: UpdateLabTestDto): Promise<LabTest> {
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
}
