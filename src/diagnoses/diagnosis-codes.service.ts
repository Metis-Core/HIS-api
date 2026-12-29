import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { paginate } from 'common/pagination';
import { IPagination } from 'common/response-format';
import { BaseCrudService } from 'common/services/crud.service';
import { containsPattern, escapeLike } from 'common/utils/like-pattern';
import { QueryDiagnosisCodesDTO } from './dto/query-diagnosis-codes.dto';
import { DiagnosisCode } from './entities/diagnosis-code.entity';

@Injectable()
export class DiagnosisCodesService extends BaseCrudService<DiagnosisCode> {
  constructor(
    @InjectRepository(DiagnosisCode)
    private readonly codes: Repository<DiagnosisCode>,
  ) {
    super(codes);
  }

  /** Codes matching the search, best match first: exact code, code prefix, then title words. */
  search(query: QueryDiagnosisCodesDTO): Promise<IPagination<DiagnosisCode>> {
    const qb = this.codes.createQueryBuilder('dc');
    if (query.system)
      qb.andWhere('dc.system = :system', { system: query.system });
    const term = query.search?.trim().toLowerCase();
    if (term) {
      const like = escapeLike(term.replace(/\./g, ''));
      qb.andWhere(
        `(REPLACE(LOWER(dc.code), '.', '') LIKE :prefix OR LOWER(dc.title) LIKE :anywhere)`,
        { prefix: `${like}%`, anywhere: containsPattern(term) },
      )
        .addSelect(
          `CASE WHEN REPLACE(LOWER(dc.code), '.', '') = :exact THEN 0 WHEN REPLACE(LOWER(dc.code), '.', '') LIKE :prefix THEN 1 ELSE 2 END`,
          'rank',
        )
        .setParameter('exact', term.replace(/\./g, ''))
        .orderBy('rank', 'ASC');
    }
    return paginate(qb.addOrderBy('dc.code', 'ASC'), query);
  }

  async findByIds(ids: string[]): Promise<DiagnosisCode[]> {
    if (ids.length === 0) return [];
    return this.codes.find({ where: { id: In(ids) } });
  }
}
