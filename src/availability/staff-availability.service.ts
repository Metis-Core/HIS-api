import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, ILike, Repository } from 'typeorm';
import { paginate } from 'common/pagination';
import { BaseCrudService } from 'common/services/crud.service';
import { IPagination } from 'common/response-format';
import { AvailabilityStatus } from 'common/enums/availability-status.enum';
import { Department } from 'common/enums/department.enum';
import { UserRole } from 'common/enums/userRoles.enum';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { containsPattern } from 'common/utils/like-pattern';
import { User } from 'src/users/entities/user.entity';
import { AvailabilityPeriodsService } from './availability-periods.service';
import {
  MAX_CALENDAR_DAYS,
  QueryAvailabilityCalendarDto,
} from './dto/query-availability-calendar.dto';
import { QueryStaffAvailabilityDto } from './dto/query-staff-availability.dto';
import { PeriodWindow } from './resolve-availability';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface StaffAvailability {
  id: string;
  username: string;
  role: UserRole;
  department: Department;
  accountStatus: AccountStatus;
  availability: AvailabilityStatus;
  until: Date | null;
  note: string | null;
}

export interface StaffCalendarRow {
  id: string;
  username: string;
  role: UserRole;
  department: Department;
  accountStatus: AccountStatus;
  periods: PeriodWindow[];
}

@Injectable()
export class StaffAvailabilityService extends BaseCrudService<User> {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly periods: AvailabilityPeriodsService,
  ) {
    super(users);
  }

  async search(
    query: QueryStaffAvailabilityDto,
    includeInactive = false,
  ): Promise<IPagination<StaffAvailability>> {
    const base: FindOptionsWhere<User> = {
      ...(includeInactive ? {} : { status: AccountStatus.ACTIVE }),
      ...(query.role ? { role: query.role } : {}),
    };
    const term = query.search?.trim();
    const where = term
      ? [
          { ...base, username: ILike(containsPattern(term)) },
          { ...base, email: ILike(containsPattern(term)) },
        ]
      : base;
    const page = await this.findPage(
      { where, order: { username: 'ASC', id: 'ASC' } },
      query,
    );
    const statuses = await this.periods.statusFor(page.items.map((u) => u.id));
    const items = page.items.map((user) => {
      const resolved = statuses.get(user.id)!;
      return {
        id: user.id,
        username: user.username,
        role: user.role,
        department: user.department,
        accountStatus: user.status,
        availability: resolved.status,
        until: resolved.until,
        note: resolved.note,
      };
    });
    return { ...page, items };
  }

  async calendar(
    query: QueryAvailabilityCalendarDto,
  ): Promise<IPagination<StaffCalendarRow>> {
    const { from, to } = query;
    if (to <= from) throw new BadRequestException('to must be after from');
    if (to.getTime() - from.getTime() > MAX_CALENDAR_DAYS * DAY_MS) {
      throw new BadRequestException(
        `Show at most ${MAX_CALENDAR_DAYS} days at a time`,
      );
    }
    const qb = this.users.createQueryBuilder('staff');
    if (!query.includeInactive) {
      qb.andWhere('staff.status = :active', { active: AccountStatus.ACTIVE });
    }
    if (query.userIds?.length) {
      qb.andWhere('staff.id IN (:...userIds)', { userIds: query.userIds });
    }
    if (query.roles?.length) {
      qb.andWhere('staff.role IN (:...roles)', { roles: query.roles });
    }
    if (query.departments?.length) {
      qb.andWhere('staff.department IN (:...departments)', {
        departments: query.departments,
      });
    }
    if (query.search?.trim()) {
      qb.andWhere('(staff.username ILIKE :term OR staff.email ILIKE :term)', {
        term: containsPattern(query.search.trim()),
      });
    }
    if (query.statuses?.length) {
      qb.andWhere(
        this.periods.whereStatusesBetween('staff', query.statuses, from, to),
      );
    }
    const page = await paginate(
      qb.orderBy('staff.username', 'ASC').addOrderBy('staff.id', 'ASC'),
      query,
    );
    const periods = await this.periods.between(
      page.items.map((user) => user.id),
      from,
      to,
    );
    const byUser = new Map<string, PeriodWindow[]>();
    periods.forEach(({ id, userId, status, startsAt, endsAt, note }) =>
      byUser.set(userId, [
        ...(byUser.get(userId) ?? []),
        { id, status, startsAt, endsAt, note },
      ]),
    );
    const items = page.items.map((user) => ({
      id: user.id,
      username: user.username,
      role: user.role,
      department: user.department,
      accountStatus: user.status,
      periods: byUser.get(user.id) ?? [],
    }));
    return { ...page, items };
  }
}
