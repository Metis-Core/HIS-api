import { Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { In, MoreThan, Repository } from 'typeorm';
import { UserRole } from 'common/enums/userRoles.enum';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { PasswordPolicyService } from 'common/security/password-policy.service';
import { PasswordService } from 'common/services/password.service';
import { Notification } from 'src/notifications/entities/notification.entity';
import { NotificationPriority } from 'src/notifications/enums/notification-priority.enum';
import { NotificationStatus } from 'src/notifications/enums/notification-status.enum';
import { NotificationType } from 'src/notifications/enums/notification-type.enum';
import { NotificationDispatcher } from 'src/notifications/notification-dispatcher.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { User } from 'src/users/entities/user.entity';
import { UsersService } from 'src/users/users.service';
import { PasswordResetRequestedEvent } from '../events/password-reset-requested.event';
import { PasswordResetRequestedListener } from './password-reset-requested.listener';

const usersRepository = { find: jest.fn() };
const notificationsRepository = {
  find: jest.fn(),
  create: jest.fn((fields: Partial<Notification>) => fields),
  save: jest.fn((fields: Partial<Notification>) =>
    Promise.resolve({ ...fields, id: `n-${fields.userId}` }),
  ),
};
const emitter = { emit: jest.fn() } as unknown as EventEmitter2;
const notificationsService = new NotificationsService(
  notificationsRepository as unknown as Repository<Notification>,
  emitter,
);
const listener = new PasswordResetRequestedListener(
  new UsersService(
    usersRepository as unknown as Repository<User>,
    {} as PasswordService,
    {} as PasswordPolicyService,
    emitter,
  ),
  notificationsService,
  new NotificationDispatcher(
    notificationsService,
    usersRepository as unknown as Repository<User>,
  ),
);

const NOW = new Date('2026-12-29T10:00:00Z');
const request = new PasswordResetRequestedEvent('nurse-1', 'amina.nakato');
const notifiedUsers = () =>
  notificationsRepository.save.mock.calls.map(([fields]) => fields.userId);

describe('PasswordResetRequestedListener', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
    usersRepository.find.mockResolvedValue([
      { id: 'admin-1' },
      { id: 'super-1' },
    ]);
    notificationsRepository.find.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('asks every administrator who can sign in to reset the password', async () => {
    // Arrange
    const event = request;
    // Act
    await listener.onPasswordResetRequested(event);
    // Assert
    expect(usersRepository.find).toHaveBeenCalledWith({
      where: {
        role: In([UserRole.SUPER_ADMIN, UserRole.ADMIN]),
        status: In([AccountStatus.ACTIVE, AccountStatus.PENDING_RESET]),
      },
      select: { id: true },
    });
    expect(notifiedUsers()).toEqual(['admin-1', 'super-1']);
    expect(notificationsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'admin-1',
        type: NotificationType.SYSTEM,
        priority: NotificationPriority.HIGH,
        status: NotificationStatus.UNREAD,
        title: 'Password reset requested',
        body: "amina.nakato can't sign in and asked for a new password.",
        actionUrl: '/users?user=nurse-1',
        resourceType: 'password_reset_request',
        resourceId: 'nurse-1',
      }),
    );
  });

  it('skips an administrator who has not read the same request from the last hour', async () => {
    // Arrange
    notificationsRepository.find.mockResolvedValue([{ userId: 'admin-1' }]);
    // Act
    await listener.onPasswordResetRequested(request);
    // Assert
    expect(notificationsRepository.find).toHaveBeenCalledWith({
      where: {
        userId: In(['admin-1', 'super-1']),
        resourceType: 'password_reset_request',
        resourceId: 'nurse-1',
        status: NotificationStatus.UNREAD,
        createdAt: MoreThan(new Date('2026-12-29T09:00:00Z')),
      },
      select: { userId: true },
    });
    expect(notifiedUsers()).toEqual(['super-1']);
  });

  it('does not tell an administrator about their own request', async () => {
    // Arrange
    const event = new PasswordResetRequestedEvent('admin-1', 'admin');
    // Act
    await listener.onPasswordResetRequested(event);
    // Assert
    expect(notifiedUsers()).toEqual(['super-1']);
  });

  it('logs instead of failing when the administrators cannot be found', async () => {
    // Arrange
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    usersRepository.find.mockRejectedValue(new Error('database down'));
    // Act
    const act = listener.onPasswordResetRequested(request);
    // Assert
    await expect(act).resolves.toBeUndefined();
    expect(notificationsRepository.save).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
  });
});
