import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { AvailabilityStatus } from 'common/enums/availability-status.enum';
import { UserRole } from 'common/enums/userRoles.enum';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { User } from 'src/users/entities/user.entity';
import { AvailabilityPeriodsService } from './availability-periods.service';
import { StaffAvailabilityService } from './staff-availability.service';

describe('StaffAvailabilityService.calendar', () => {
  const from = new Date('2026-12-28T00:00:00+03:00');
  const to = new Date('2027-01-04T00:00:00+03:00');
  const qb = {
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn(),
  };
  const users = { createQueryBuilder: jest.fn(() => qb) };
  const periods = { between: jest.fn(), whereStatusesBetween: jest.fn() };
  let service: StaffAvailabilityService;

  beforeEach(() => {
    jest.clearAllMocks();
    qb.getManyAndCount.mockResolvedValue([
      [
        {
          id: 'u1',
          username: 'amina',
          role: UserRole.DOCTOR,
          department: 'outpatient_clinic',
          status: AccountStatus.ACTIVE,
        },
        {
          id: 'u2',
          username: 'brian',
          role: UserRole.NURSE,
          department: 'triage',
          status: AccountStatus.ACTIVE,
        },
      ],
      2,
    ]);
    periods.between.mockResolvedValue([
      {
        id: 'p1',
        userId: 'u1',
        status: AvailabilityStatus.ON_LEAVE,
        startsAt: from,
        endsAt: null,
        note: 'Annual leave',
        createdById: 'admin',
      },
    ]);
    service = new StaffAvailabilityService(
      users as unknown as Repository<User>,
      periods as unknown as AvailabilityPeriodsService,
    );
  });

  it('returns each person with only their own periods in the range', async () => {
    // Act
    const page = await service.calendar({ from, to });

    // Assert
    expect(periods.between).toHaveBeenCalledWith(['u1', 'u2'], from, to);
    expect(page.items).toEqual([
      expect.objectContaining({
        id: 'u1',
        accountStatus: AccountStatus.ACTIVE,
        periods: [
          {
            id: 'p1',
            status: AvailabilityStatus.ON_LEAVE,
            startsAt: from,
            endsAt: null,
            note: 'Annual leave',
          },
        ],
      }),
      expect.objectContaining({ id: 'u2', periods: [] }),
    ]);
  });

  it('lists active accounts only unless inactive ones are asked for', async () => {
    // Act
    await service.calendar({ from, to });
    await service.calendar({ from, to, includeInactive: true });

    // Assert
    const activeFilters = qb.andWhere.mock.calls.filter(
      ([sql]) => sql === 'staff.status = :active',
    );
    expect(activeFilters).toHaveLength(1);
  });

  it('narrows to the chosen people, roles, departments and statuses', async () => {
    // Arrange
    const statusFilter = {};
    periods.whereStatusesBetween.mockReturnValue(statusFilter);

    // Act
    await service.calendar({
      from,
      to,
      userIds: ['u1'],
      roles: [UserRole.DOCTOR],
      statuses: [AvailabilityStatus.ON_LEAVE],
    });

    // Assert
    expect(qb.andWhere).toHaveBeenCalledWith('staff.id IN (:...userIds)', {
      userIds: ['u1'],
    });
    expect(qb.andWhere).toHaveBeenCalledWith('staff.role IN (:...roles)', {
      roles: [UserRole.DOCTOR],
    });
    expect(periods.whereStatusesBetween).toHaveBeenCalledWith(
      'staff',
      [AvailabilityStatus.ON_LEAVE],
      from,
      to,
    );
    expect(qb.andWhere).toHaveBeenCalledWith(statusFilter);
  });

  it.each([
    ['ends before it starts', to, from],
    [
      'spans more than 92 days',
      from,
      new Date(from.getTime() + 93 * 24 * 60 * 60 * 1000),
    ],
  ])('rejects a range that %s', async (_case, start, end) => {
    // Act
    const act = service.calendar({ from: start, to: end });

    // Assert
    await expect(act).rejects.toBeInstanceOf(BadRequestException);
    expect(users.createQueryBuilder).not.toHaveBeenCalled();
  });
});
