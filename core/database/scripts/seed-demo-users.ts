import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { In } from 'typeorm';
import { Department } from 'common/enums/department.enum';
import { UserRole } from 'common/enums/userRoles.enum';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { User } from 'src/users/entities/user.entity';
import {
  errorMessage,
  provisionUser,
  withUsersService,
} from './provision-users';

const DEMO_USERS = [
  {
    username: 'demo.admin',
    role: UserRole.ADMIN,
    department: Department.ADMINISTRATION,
  },
  {
    username: 'demo.reception',
    role: UserRole.RECEPTIONIST,
    department: Department.RECEPTION,
  },
  {
    username: 'demo.nurse',
    role: UserRole.NURSE,
    department: Department.TRIAGE,
  },
  {
    username: 'demo.doctor',
    role: UserRole.DOCTOR,
    department: Department.OUTPATIENT_CLINIC,
  },
  {
    username: 'demo.lab',
    role: UserRole.LAB_TECH,
    department: Department.MAIN_LABORATORY,
  },
  {
    username: 'demo.pharmacist',
    role: UserRole.PHARMACIST,
    department: Department.MAIN_PHARMACY,
  },
  {
    username: 'demo.accountant',
    role: UserRole.ACCOUNTANT,
    department: Department.FINANCE,
  },
] as const;

const logger = new Logger('SeedDemoUsers');

async function seedDemoUsers(): Promise<void> {
  const database = process.env.DB_NAME ?? '';
  if (!database.endsWith('_demo')) {
    throw new Error(
      `Refusing to add demo accounts to "${database}": the database name must end in _demo`,
    );
  }
  const password = process.env.DEMO_PASSWORD;
  if (!password) throw new Error('Set DEMO_PASSWORD for the demo accounts');

  await withUsersService(async (usersService) => {
    for (const { username, role, department } of DEMO_USERS) {
      try {
        const outcome = await provisionUser(usersService, {
          username,
          email: `${username}@demo.metis.local`,
          password,
          role,
          department,
          status: AccountStatus.ACTIVE,
        });
        logger.log(`${username}: ${outcome}`);
      } catch (error) {
        logger.error(`${username}: ${errorMessage(error)}`);
      }
    }
    const users = await usersService.findByWhere({
      where: { username: In(DEMO_USERS.map((user) => user.username)) },
    });
    await Promise.all(
      users
        .filter((user: User) => !user.onboardedAt)
        .map((user: User) =>
          usersService.update(user.id, { onboardedAt: new Date() }),
        ),
    );
  });
}

void seedDemoUsers().catch((error) => {
  logger.error(errorMessage(error));
  process.exit(1);
});
