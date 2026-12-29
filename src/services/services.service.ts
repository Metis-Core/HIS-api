import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IPagination } from 'common/response-format';
import { paginate } from 'common/pagination';
import { BaseCrudService } from 'common/services/crud.service';
import { containsPattern } from 'common/utils/like-pattern';
import {
  assertMinimumWithinPrice,
  assertUpdatedMinimum,
} from 'common/utils/minimum-price';
import { CreateServiceDTO } from './dto/create-service.dto';
import { QueryServicesDTO } from './dto/query-services.dto';
import { UpdateServiceDTO } from './dto/update-service.dto';
import { Service } from './entities/service.entity';
import { ServiceCode } from './service-codes';

@Injectable()
export class ServicesService extends BaseCrudService<Service> {
  private readonly logger = new Logger(ServicesService.name);

  constructor(
    @InjectRepository(Service)
    private readonly servicesRepository: Repository<Service>,
  ) {
    super(servicesRepository);
  }

  override async create(dto: CreateServiceDTO): Promise<Service> {
    await this.assertNameAndCodeFree(dto.name, dto.code);
    assertMinimumWithinPrice(dto.fee, dto.minFee);
    return super.create(dto);
  }

  findAllPaginated(query: QueryServicesDTO): Promise<IPagination<Service>> {
    const sortOrder = query.sortOrder ?? 'ASC';
    const qb = this.servicesRepository.createQueryBuilder('service');
    if (query.search?.trim()) {
      qb.andWhere('service.name ILIKE :term', {
        term: containsPattern(query.search.trim()),
      });
    }
    if (query.isActive !== undefined) {
      qb.andWhere('service.isActive = :isActive', { isActive: query.isActive });
    }
    return paginate(
      qb.orderBy('service.name', sortOrder).addOrderBy('service.id', sortOrder),
      query,
    );
  }

  findActiveByCode(code: string): Promise<Service | null> {
    return this.servicesRepository.findOne({ where: { code, isActive: true } });
  }

  async findConsultationService(): Promise<Service | null> {
    const byCode = await this.servicesRepository.findOne({
      where: { code: ServiceCode.CONSULTATION, isActive: true },
    });
    if (byCode) return byCode;
    const byName = await this.findConsultationServiceByName();
    if (byName) {
      // Legacy fallback for databases where no service carries the code yet.
      this.logger.warn(
        `No active service has code ${ServiceCode.CONSULTATION}; using "${byName.name}" matched by name`,
      );
    }
    return byName;
  }

  private findConsultationServiceByName(): Promise<Service | null> {
    return this.servicesRepository
      .createQueryBuilder('service')
      .where('service.isActive = true')
      .andWhere('LOWER(service.name) LIKE :name', { name: 'consultation%' })
      .orderBy('service.name', 'ASC')
      .getOne();
  }

  override async update(id: string, dto: UpdateServiceDTO): Promise<Service> {
    await this.assertNameAndCodeFree(dto.name, dto.code, id);
    const current = await this.findOne(id);
    assertUpdatedMinimum(
      { price: current.fee, minimum: current.minFee },
      { price: dto.fee, minimum: dto.minFee },
    );
    return super.update(id, dto);
  }

  private async assertNameAndCodeFree(
    name?: string,
    code?: string,
    excludeId?: string,
  ): Promise<void> {
    if (name) {
      await this.assertUnique(
        { name },
        'A service with this name already exists',
        excludeId,
      );
    }
    if (code) {
      await this.assertUnique(
        { code },
        'A service with this code already exists',
        excludeId,
      );
    }
  }
}
