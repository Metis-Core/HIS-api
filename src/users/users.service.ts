import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, ILike, Repository } from 'typeorm';
import { IPagination } from 'common/response-format';
import { Department } from 'common/enums/department.enum';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { UserRole } from 'common/enums/userRoles.enum';
import { PasswordService } from 'common/services/password.service';
import { PasswordPolicyService } from 'common/security/password-policy.service';
import { containsPattern } from 'common/utils/like-pattern';
import { CreateUserDto } from './dto/create-user.dto';
import { QueryUsersDto } from './dto/query-users.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import type { AuthenticatedUser } from 'common/interfaces/authenticated-user.interface';
import { UserAccountChangedEvent } from './events/user-account-changed.event';
import { User } from './entities/user.entity';
import { assertCanDelete, assertCanManage } from './user-access.policy';
import { BaseCrudService } from '../../common/services/crud.service';

@Injectable()
export class UsersService extends BaseCrudService<User> {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly passwordService: PasswordService,
    private readonly passwordPolicy: PasswordPolicyService,
    private readonly events: EventEmitter2,
  ) {
    super(usersRepository);
  }

  async create(
    createUserDto: CreateUserDto,
    options: { trustedProvisioning?: boolean } = {},
  ): Promise<User> {
    await this.passwordPolicy.assertAcceptable(
      createUserDto.password,
      { username: createUserDto.username, email: createUserDto.email },
      options,
    );
    return this.persistUser({
      email: createUserDto.email,
      username: createUserDto.username,
      password: createUserDto.password,
      role: createUserDto.role,
      department: createUserDto.department,
      status: createUserDto.status ?? AccountStatus.PENDING_RESET,
      passwordLastChangedAt: null,
    });
  }

  async search(query: QueryUsersDto): Promise<IPagination<User>> {
    const { sortOrder = 'DESC', role, department, status } = query;
    const base: FindOptionsWhere<User> = {
      ...(role ? { role } : {}),
      ...(department ? { department } : {}),
      ...(status ? { status } : {}),
    };
    const term = query.search?.trim();
    const where = term
      ? [
          { ...base, username: ILike(containsPattern(term)) },
          { ...base, email: ILike(containsPattern(term)) },
        ]
      : base;

    return this.findPage(
      { where, order: { createdAt: sortOrder, id: sortOrder } },
      query,
    );
  }

  async findById(id: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id } });
  }

  async findByEmailOrUsername(identifier: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('LOWER(user.email) = :email OR user.username = :username', {
        email: identifier.toLowerCase(),
        username: identifier,
      })
      .getOne();
  }

  async updateAsActor(
    id: string,
    updateUserDto: UpdateUserDto,
    actor: AuthenticatedUser,
  ): Promise<User> {
    const user = await this.findOne(id);
    assertCanManage(actor, user, updateUserDto);
    const { role: previousRole, status: previousStatus } = user;

    if (updateUserDto.password) {
      await this.passwordPolicy.assertAcceptable(updateUserDto.password, {
        username: updateUserDto.username ?? user.username,
        email: updateUserDto.email ?? user.email,
      });
      user.passwordHash = await this.passwordService.hash(
        updateUserDto.password,
      );
      user.passwordLastChangedAt = new Date();
      // An admin-set password is temporary; the owner must choose their own.
      if (actor.id !== user.id) user.status = AccountStatus.PENDING_RESET;
    }
    if (updateUserDto.email) {
      user.email = updateUserDto.email.toLowerCase();
    }
    if (updateUserDto.username) {
      user.username = updateUserDto.username;
    }
    if (updateUserDto.role) {
      user.role = updateUserDto.role;
    }
    if (updateUserDto.department) {
      user.department = updateUserDto.department;
    }
    if (updateUserDto.status && !updateUserDto.password) {
      user.status = updateUserDto.status;
    }

    await this.usersRepository.save(user);
    if (user.role !== previousRole || user.status !== previousStatus) {
      this.announceAccountChange(id);
    }
    return this.findOne(id);
  }

  async removeAsActor(id: string, actor: AuthenticatedUser): Promise<void> {
    const user = await this.findOne(id);
    assertCanDelete(actor, user);
    await this.remove(id);
    this.announceAccountChange(id);
  }

  private announceAccountChange(userId: string): void {
    this.events.emit(
      UserAccountChangedEvent.channel,
      new UserAccountChangedEvent(userId),
    );
  }

  async changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :userId', { userId })
      .getOne();
    // 400 rather than 401 so the client does not treat it as an expired session.
    if (!user || !(await this.verifyPassword(user, currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }
    await this.passwordPolicy.assertAcceptable(
      newPassword,
      { username: user.username, email: user.email },
      { currentPasswordHash: user.passwordHash },
    );

    user.passwordHash = await this.passwordService.hash(newPassword);
    user.passwordLastChangedAt = new Date();
    if (user.status === AccountStatus.PENDING_RESET) {
      user.status = AccountStatus.ACTIVE;
    }
    await this.usersRepository.save(user);
  }

  async updateOwnProfile(
    userId: string,
    changes: { username: string; currentPassword: string },
  ): Promise<User> {
    const { username } = changes;
    const user = await this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :userId', { userId })
      .getOne();
    if (!user || !(await this.verifyPassword(user, changes.currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }
    await this.assertUnique({ username }, 'Username already in use', userId);
    user.username = username;
    await this.usersRepository.save(user);
    return this.findOne(userId);
  }

  assertAccountUsable(user: User): void {
    if (
      user.status === AccountStatus.SUSPENDED ||
      user.status === AccountStatus.INACTIVE
    ) {
      throw new ForbiddenException('Your account is inactive or suspended.');
    }
  }

  async verifyPassword(user: User, password: string): Promise<boolean> {
    if (!user.passwordHash) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return this.passwordService.verify(user.passwordHash, password);
  }

  private async persistUser(input: {
    email: string;
    username: string;
    password: string;
    role: UserRole;
    department: Department;
    status: AccountStatus;
    passwordLastChangedAt: Date | null;
  }): Promise<User> {
    const email = input.email.toLowerCase();
    const existing = await this.usersRepository.findOne({
      where: [{ email }, { username: input.username }],
    });

    if (existing) {
      throw new ConflictException('Email or username already in use');
    }

    const passwordHash = await this.passwordService.hash(input.password);
    const user = this.usersRepository.create({
      email,
      username: input.username,
      passwordHash,
      role: input.role,
      department: input.department,
      status: input.status,
      passwordLastChangedAt: input.passwordLastChangedAt,
    });

    const saved = await this.usersRepository.save(user);
    return this.findOne(saved.id);
  }
}
