import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { LabTestsService } from 'src/lab/lab-tests.service';
import { ProcedureTestsService } from 'src/orders/procedure-tests.service';
import { ServicesService } from 'src/services/services.service';
import { PriceListItem } from './entities/price-list-item.entity';
import { PriceListKind } from './enums/price-list-kind.enum';
import { PriceListService } from './price-list.service';

describe('PriceListService', () => {
  const qb = {
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  };
  const items = {
    createQueryBuilder: jest.fn(() => qb),
    findOneBy: jest.fn(),
  };
  const services = { update: jest.fn() };
  const labTests = { update: jest.fn() };
  const procedureTests = { edit: jest.fn() };
  let service: PriceListService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PriceListService(
      items as unknown as Repository<PriceListItem>,
      services as unknown as ServicesService,
      labTests as unknown as LabTestsService,
      procedureTests as unknown as ProcedureTestsService,
    );
  });

  describe('search', () => {
    it('filters by kind, category and status and escapes the search term', async () => {
      // Act
      await service.search({
        kind: PriceListKind.LAB,
        category: 'hematology',
        isActive: true,
        search: '50%',
      });

      // Assert
      expect(qb.andWhere).toHaveBeenCalledWith('item.kind = :kind', {
        kind: PriceListKind.LAB,
      });
      expect(qb.andWhere).toHaveBeenCalledWith('item.category = :category', {
        category: 'hematology',
      });
      expect(qb.andWhere).toHaveBeenCalledWith('item.isActive = :isActive', {
        isActive: true,
      });
      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(String), {
        term: '%50\\%%',
      });
    });
  });

  describe('updatePricing', () => {
    it('prices a general service through its fee and minimum fee', async () => {
      // Arrange
      items.findOneBy.mockResolvedValue({ id: 's1', kind: 'service' });

      // Act
      await service.updatePricing(PriceListKind.SERVICE, 's1', {
        price: 30000,
        minPrice: 25000,
      });

      // Assert
      expect(services.update).toHaveBeenCalledWith('s1', {
        fee: 30000,
        minFee: 25000,
      });
    });

    it('prices imaging through the procedure catalogue', async () => {
      // Arrange
      items.findOneBy.mockResolvedValue({ id: 'p1', kind: 'imaging' });

      // Act
      await service.updatePricing(PriceListKind.IMAGING, 'p1', {
        minPrice: null,
      });

      // Assert
      expect(procedureTests.edit).toHaveBeenCalledWith('p1', {
        minPrice: null,
      });
      expect(labTests.update).not.toHaveBeenCalled();
    });

    it('rejects an id that does not belong to the given kind', async () => {
      // Arrange
      items.findOneBy.mockResolvedValue(null);

      // Act
      const act = service.updatePricing(PriceListKind.LAB, 'x', { price: 1 });

      // Assert
      await expect(act).rejects.toBeInstanceOf(NotFoundException);
      expect(labTests.update).not.toHaveBeenCalled();
    });
  });
});
