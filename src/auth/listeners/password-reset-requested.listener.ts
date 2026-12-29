import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { In, MoreThan } from 'typeorm';
import { RoleGroups } from 'common/access/role-groups';
import { NotificationPriority } from 'src/notifications/enums/notification-priority.enum';
import { NotificationStatus } from 'src/notifications/enums/notification-status.enum';
import { NotificationType } from 'src/notifications/enums/notification-type.enum';
import { NotificationDispatcher } from 'src/notifications/notification-dispatcher.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { SIGN_IN_STATUSES } from 'src/users/user-access.policy';
import { UsersService } from 'src/users/users.service';
import { PasswordResetRequestedEvent } from '../events/password-reset-requested.event';

export const PASSWORD_RESET_REQUEST_RESOURCE = 'password_reset_request';

const REPEAT_WINDOW_MS = 60 * 60 * 1000;

@Injectable()
export class PasswordResetRequestedListener {
  private readonly logger = new Logger(PasswordResetRequestedListener.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly notificationsService: NotificationsService,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  @OnEvent(PasswordResetRequestedEvent.channel, { async: true })
  async onPasswordResetRequested(
    event: PasswordResetRequestedEvent,
  ): Promise<void> {
    try {
      const recipients = await this.adminsToTell(event.userId);
      await this.dispatcher.toUsers(recipients, {
        type: NotificationType.SYSTEM,
        priority: NotificationPriority.HIGH,
        title: 'Password reset requested',
        body: `${event.username} can't sign in and asked for a new password.`,
        actionUrl: `/users?user=${event.userId}`,
        resourceType: PASSWORD_RESET_REQUEST_RESOURCE,
        resourceId: event.userId,
      });
    } catch (error) {
      this.logger.error(
        'Failed to tell administrators about a password reset request',
        error as Error,
      );
    }
  }

  private async adminsToTell(requesterId: string): Promise<string[]> {
    const admins = await this.usersService.findByWhere({
      where: {
        role: In([...RoleGroups.ADMINS.roles]),
        status: In([...SIGN_IN_STATUSES]),
      },
      select: { id: true },
    });
    const adminIds = admins
      .map((admin) => admin.id)
      .filter((id) => id !== requesterId);
    if (adminIds.length === 0) {
      this.logger.warn('No administrator can see a password reset request');
      return [];
    }

    const unreadRequests = await this.notificationsService.findByWhere({
      where: {
        userId: In(adminIds),
        resourceType: PASSWORD_RESET_REQUEST_RESOURCE,
        resourceId: requesterId,
        status: NotificationStatus.UNREAD,
        createdAt: MoreThan(new Date(Date.now() - REPEAT_WINDOW_MS)),
      },
      select: { userId: true },
    });
    const alreadyTold = new Set(unreadRequests.map(({ userId }) => userId));
    return adminIds.filter((id) => !alreadyTold.has(id));
  }
}
