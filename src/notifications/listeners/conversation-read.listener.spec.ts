import { EventEmitter2 } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { ConversationReadEvent } from 'src/messages/events/conversation-read.event';
import { Notification } from '../entities/notification.entity';
import { NotificationStatus } from '../enums/notification-status.enum';
import { NotificationType } from '../enums/notification-type.enum';
import { NotificationsService } from '../notifications.service';
import { ConversationReadListener } from './conversation-read.listener';

const updateQuery = {
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  execute: jest.fn(),
};
const repository = { createQueryBuilder: jest.fn(() => updateQuery) };
const listener = new ConversationReadListener(
  new NotificationsService(
    repository as unknown as Repository<Notification>,
    { emit: jest.fn() } as unknown as EventEmitter2,
  ),
);

describe('ConversationReadListener', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    updateQuery.execute.mockResolvedValue({ affected: 2 });
  });

  it("marks the reader's message notifications for that person read", async () => {
    await listener.onConversationRead(
      new ConversationReadEvent('me', { withUserId: 'them' }),
    );

    expect(updateQuery.set).toHaveBeenCalledWith({
      status: NotificationStatus.READ,
      readAt: expect.any(Date) as Date,
    });
    expect(updateQuery.where).toHaveBeenCalledWith({
      userId: 'me',
      status: NotificationStatus.UNREAD,
    });
    expect(updateQuery.andWhere).toHaveBeenCalledWith({
      actionUrl: '/messages?with=them',
    });
    expect(updateQuery.andWhere).toHaveBeenCalledWith({
      type: NotificationType.MESSAGE,
    });
  });

  it("marks the reader's message notifications for a team thread read", async () => {
    await listener.onConversationRead(
      new ConversationReadEvent('me', { team: 'pharmacy' }),
    );

    expect(updateQuery.andWhere).toHaveBeenCalledWith({
      actionUrl: '/messages?team=pharmacy',
    });
    expect(updateQuery.andWhere).toHaveBeenCalledWith({
      type: NotificationType.MESSAGE,
    });
  });
});
