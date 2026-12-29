import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RoleGroups } from 'common/access/role-groups';
import { ROLES_KEY } from 'common/decorators/roles.decorator';
import { CloseRemainingDto } from './dto/close-remaining.dto';
import { PharmacyController } from './pharmacy.controller';
import { PharmacyService } from './pharmacy.service';

const pharmacy = { closeRemaining: jest.fn() };

const rolesFor = (handler: keyof PharmacyController) =>
  new Reflector().get<unknown>(
    ROLES_KEY,
    Object.getOwnPropertyDescriptor(PharmacyController.prototype, handler)
      ?.value as () => unknown,
  );

describe('PharmacyController', () => {
  let controller: PharmacyController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PharmacyController],
      providers: [{ provide: PharmacyService, useValue: pharmacy }],
    }).compile();
    controller = module.get(PharmacyController);
  });

  it('lets the same pharmacists and administrators who dispense close what will not be given', () => {
    expect(rolesFor('closeRemaining')).toEqual(RoleGroups.DISPENSERS.roles);
    expect(rolesFor('dispense')).toEqual(RoleGroups.DISPENSERS.roles);
  });

  it('answers a closed prescription in the standard envelope', async () => {
    pharmacy.closeRemaining.mockResolvedValue({ id: 'rx1' });

    const response = await controller.closeRemaining('rx1', {
      reason: 'Out of stock',
    });

    expect(pharmacy.closeRemaining).toHaveBeenCalledWith('rx1', {
      reason: 'Out of stock',
    });
    expect(response).toEqual({ status: 'success', data: { id: 'rx1' } });
  });

  describe('close-remaining body', () => {
    const check = async (reason: unknown) => {
      const dto = plainToInstance(CloseRemainingDto, { reason });
      return { dto, errors: await validate(dto) };
    };

    it('trims the reason', async () => {
      const { dto, errors } = await check('  Out of stock  ');

      expect(errors).toHaveLength(0);
      expect(dto.reason).toBe('Out of stock');
    });

    it.each([
      ['missing', undefined],
      ['blank', '   '],
      ['over 255 characters', 'x'.repeat(256)],
    ])('refuses a reason that is %s', async (_case, reason) => {
      const { errors } = await check(reason);

      expect(errors.map((e) => e.property)).toEqual(['reason']);
    });
  });
});
