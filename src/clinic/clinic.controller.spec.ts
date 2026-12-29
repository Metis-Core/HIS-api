import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { RoleGroups } from 'common/access/role-groups';
import { ROLES_KEY } from 'common/decorators/roles.decorator';
import { ClinicController } from './clinic.controller';
import { ClinicRecordsService } from './clinic-records.service';

const records = { amend: jest.fn(), findOne: jest.fn() };

describe('ClinicController', () => {
  let controller: ClinicController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      controllers: [ClinicController],
      providers: [{ provide: ClinicRecordsService, useValue: records }],
    }).compile();
    controller = module.get(ClinicController);
  });

  it.each(['findOne', 'amend'] as const)(
    'opens %s to clinical staff; the service decides who may change a record',
    (method) => {
      // Act
      const roles = new Reflector().get<unknown>(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(ClinicController.prototype, method)
          ?.value as () => unknown,
      );

      // Assert
      expect(roles).toEqual(RoleGroups.CLINICAL_STAFF.roles);
    },
  );

  it('hands the change and its reason to the service and wraps the answer', async () => {
    // Arrange
    const dto = { data: { vaccine: 'BCG' }, reason: 'Wrong batch' };
    records.amend.mockResolvedValue({ id: 'r1', revisions: [] });

    // Act
    const response = await controller.amend('r1', dto);

    // Assert
    expect(records.amend).toHaveBeenCalledWith('r1', dto);
    expect(response).toEqual({
      status: 'success',
      data: { id: 'r1', revisions: [] },
    });
  });
});
