import { BadRequestException, ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ILike } from 'typeorm';
import { UserRole } from 'common/enums/userRoles.enum';
import { Department } from 'common/enums/department.enum';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { PasswordPolicyService } from 'common/security/password-policy.service';
import { PasswordService } from 'common/services/password.service';
import { UserAccountChangedEvent } from './events/user-account-changed.event';
import { User } from './entities/user.entity';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;
  const queryBuilder = {
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
  };
  const repository = {
    find: jest.fn(),
    findOne: jest.fn(),
    findAndCount: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
    createQueryBuilder: jest.fn(() => queryBuilder),
  };
  const passwords = { hash: jest.fn(), verify: jest.fn() };
  const passwordPolicy = { assertAcceptable: jest.fn() };
  const events = { emit: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    passwordPolicy.assertAcceptable.mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: getRepositoryToken(User),
          useValue: repository,
        },
        {
          provide: PasswordService,
          useValue: passwords,
        },
        { provide: PasswordPolicyService, useValue: passwordPolicy },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('treats LIKE wildcards in the search as plain text', async () => {
    repository.findAndCount.mockResolvedValue([[], 0]);

    await service.search({ search: '50%_' });

    expect(repository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { username: ILike('%50\\%\\_%') },
          { email: ILike('%50\\%\\_%') },
        ],
      }),
    );
  });

  describe('create', () => {
    const dto = {
      email: 'Amina.Nakato@his.local',
      username: 'amina.nakato',
      password: 'Kiwi-Lantern-4827!',
      role: UserRole.NURSE,
      department: Department.TRIAGE,
    };

    it('checks the new password against the username and email', async () => {
      // Arrange
      repository.findOne.mockResolvedValueOnce(null).mockResolvedValue({});
      repository.create.mockReturnValue({});
      repository.save.mockResolvedValue({ id: 'u1' });
      passwords.hash.mockResolvedValue('hashed');

      // Act
      await service.create(dto);

      // Assert
      expect(passwordPolicy.assertAcceptable).toHaveBeenCalledWith(
        'Kiwi-Lantern-4827!',
        { username: 'amina.nakato', email: 'Amina.Nakato@his.local' },
        {},
      );
    });

    it('passes the trusted-provisioning option on to the password check', async () => {
      // Arrange
      repository.findOne.mockResolvedValueOnce(null).mockResolvedValue({});
      repository.create.mockReturnValue({});
      repository.save.mockResolvedValue({ id: 'u1' });
      passwords.hash.mockResolvedValue('hashed');

      // Act
      await service.create(dto, { trustedProvisioning: true });

      // Assert
      expect(passwordPolicy.assertAcceptable).toHaveBeenCalledWith(
        dto.password,
        expect.anything(),
        { trustedProvisioning: true },
      );
    });

    it('does not create the user when the password is refused', async () => {
      // Arrange
      passwordPolicy.assertAcceptable.mockRejectedValue(
        new BadRequestException(['password must contain a symbol']),
      );

      // Act
      const act = service.create(dto);

      // Assert
      await expect(act).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.save).not.toHaveBeenCalled();
    });
  });

  describe('account changes', () => {
    const admin = { id: 'admin-1', role: UserRole.ADMIN };
    const doctor = () => ({
      id: 'doc-1',
      role: UserRole.DOCTOR,
      status: AccountStatus.ACTIVE,
    });

    it('announces a suspension so waiting patients are moved', async () => {
      repository.findOne.mockResolvedValue(doctor());
      repository.save.mockImplementation((user: unknown) => user);

      await service.updateAsActor(
        'doc-1',
        { status: AccountStatus.SUSPENDED },
        admin as never,
      );

      expect(events.emit).toHaveBeenCalledWith(
        UserAccountChangedEvent.channel,
        new UserAccountChangedEvent('doc-1'),
      );
    });

    it('stays quiet when neither role nor status changed', async () => {
      repository.findOne.mockResolvedValue(doctor());
      repository.save.mockImplementation((user: unknown) => user);

      await service.updateAsActor(
        'doc-1',
        { department: undefined },
        admin as never,
      );

      expect(events.emit).not.toHaveBeenCalled();
    });

    it('makes a password an admin sets for someone else temporary', async () => {
      // Arrange
      repository.findOne.mockResolvedValue(doctor());
      repository.save.mockImplementation((user: unknown) => user);
      passwords.hash.mockResolvedValue('hashed');

      // Act
      await service.updateAsActor(
        'doc-1',
        { password: 'Temporary-Lantern-4827!' },
        admin as never,
      );

      // Assert
      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          passwordHash: 'hashed',
          status: AccountStatus.PENDING_RESET,
        }),
      );
    });

    it('keeps an admin active when they set their own password', async () => {
      // Arrange
      repository.findOne.mockResolvedValue({
        id: admin.id,
        role: UserRole.ADMIN,
        status: AccountStatus.ACTIVE,
      });
      repository.save.mockImplementation((user: unknown) => user);
      passwords.hash.mockResolvedValue('hashed');

      // Act
      await service.updateAsActor(
        admin.id,
        { password: 'Kiwi-Own-Pass-4827!' },
        admin as never,
      );

      // Assert
      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        }),
      );
    });

    it('checks a password an admin sets against the updated username and email', async () => {
      // Arrange
      repository.findOne.mockResolvedValue({
        ...doctor(),
        username: 'old.name',
        email: 'old@his.local',
      });
      repository.save.mockImplementation((user: unknown) => user);
      passwords.hash.mockResolvedValue('hashed');

      // Act
      await service.updateAsActor(
        'doc-1',
        { password: 'Temporary-Lantern-4827!', username: 'new.name' },
        admin as never,
      );

      // Assert
      expect(passwordPolicy.assertAcceptable).toHaveBeenCalledWith(
        'Temporary-Lantern-4827!',
        { username: 'new.name', email: 'old@his.local' },
      );
    });

    it('leaves the account untouched when the admin-set password is refused', async () => {
      // Arrange
      repository.findOne.mockResolvedValue(doctor());
      passwordPolicy.assertAcceptable.mockRejectedValue(
        new BadRequestException(['password must contain a symbol']),
      );

      // Act
      const act = service.updateAsActor(
        'doc-1',
        { password: 'weak' },
        admin as never,
      );

      // Assert
      await expect(act).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('announces a deletion', async () => {
      repository.findOne.mockResolvedValue(doctor());

      await service.removeAsActor('doc-1', admin as never);

      expect(events.emit).toHaveBeenCalledWith(
        UserAccountChangedEvent.channel,
        new UserAccountChangedEvent('doc-1'),
      );
    });
  });

  describe('changeOwnPassword', () => {
    it('ends the temporary password once the owner chooses their own', async () => {
      // Arrange
      queryBuilder.getOne.mockResolvedValue({
        id: 'u1',
        passwordHash: 'temporary-hash',
        status: AccountStatus.PENDING_RESET,
      });
      passwords.verify.mockResolvedValue(true);
      passwords.hash.mockResolvedValue('own-hash');

      // Act
      await service.changeOwnPassword(
        'u1',
        'Temporary-Lantern-4827!',
        'Kiwi-Own-Pass-4827!',
      );

      // Assert
      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          passwordHash: 'own-hash',
          status: AccountStatus.ACTIVE,
        }),
      );
    });

    it('checks the new password against the stored hash and the account details', async () => {
      // Arrange
      queryBuilder.getOne.mockResolvedValue({
        id: 'u1',
        username: 'amina.nakato',
        email: 'amina.nakato@his.local',
        passwordHash: 'temporary-hash',
        status: AccountStatus.PENDING_RESET,
      });
      passwords.verify.mockResolvedValue(true);
      passwords.hash.mockResolvedValue('own-hash');

      // Act
      await service.changeOwnPassword('u1', 'current', 'Kiwi-Own-Pass-4827!');

      // Assert
      expect(passwordPolicy.assertAcceptable).toHaveBeenCalledWith(
        'Kiwi-Own-Pass-4827!',
        { username: 'amina.nakato', email: 'amina.nakato@his.local' },
        { currentPasswordHash: 'temporary-hash' },
      );
    });

    it('keeps the old password when the new one is refused', async () => {
      // Arrange
      queryBuilder.getOne.mockResolvedValue({
        id: 'u1',
        passwordHash: 'temporary-hash',
        status: AccountStatus.PENDING_RESET,
      });
      passwords.verify.mockResolvedValue(true);
      passwordPolicy.assertAcceptable.mockRejectedValue(
        new BadRequestException([
          'choose a password different from your current one',
        ]),
      );

      // Act
      const act = service.changeOwnPassword('u1', 'current', 'current');

      // Assert
      await expect(act).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('checks the current password before the new one', async () => {
      // Arrange
      queryBuilder.getOne.mockResolvedValue({ id: 'u1', passwordHash: 'h' });
      passwords.verify.mockResolvedValue(false);

      // Act
      const act = service.changeOwnPassword(
        'u1',
        'wrong',
        'Kiwi-Own-Pass-4827!',
      );

      // Assert
      await expect(act).rejects.toThrow('Current password is incorrect');
      expect(passwordPolicy.assertAcceptable).not.toHaveBeenCalled();
    });
  });

  describe('updateOwnProfile', () => {
    it('changes the username after the current password is confirmed', async () => {
      // Arrange
      const user = { id: 'u1', username: 'old', passwordHash: 'h' };
      queryBuilder.getOne.mockResolvedValue(user);
      passwords.verify.mockResolvedValue(true);
      repository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'u1', username: 'newname' });

      // Act
      await service.updateOwnProfile('u1', {
        username: 'newname',
        currentPassword: 'pw',
      });

      // Assert
      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'newname' }),
      );
    });

    it('rejects a wrong current password with 400', async () => {
      // Arrange
      queryBuilder.getOne.mockResolvedValue({ id: 'u1', passwordHash: 'h' });
      passwords.verify.mockResolvedValue(false);

      // Act
      const act = service.updateOwnProfile('u1', {
        username: 'newname',
        currentPassword: 'bad',
      });

      // Assert
      await expect(act).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('rejects a username already used by someone else', async () => {
      // Arrange
      queryBuilder.getOne.mockResolvedValue({ id: 'u1', passwordHash: 'h' });
      passwords.verify.mockResolvedValue(true);
      repository.findOne.mockResolvedValue({ id: 'u2' });

      // Act
      const act = service.updateOwnProfile('u1', {
        username: 'taken',
        currentPassword: 'pw',
      });

      // Assert
      await expect(act).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
