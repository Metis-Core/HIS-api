import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ConversationReadEvent } from 'src/messages/events/conversation-read.event';
import { NotificationType } from '../enums/notification-type.enum';
import { NotificationsService } from '../notifications.service';
import { conversationUrl } from './conversation-url';

@Injectable()
export class ConversationReadListener {
  constructor(private readonly notifications: NotificationsService) {}

  @OnEvent(ConversationReadEvent.channel, { async: true })
  async onConversationRead(event: ConversationReadEvent): Promise<void> {
    await this.notifications.markMatchingAsRead(event.readerId, {
      type: NotificationType.MESSAGE,
      actionUrl: conversationUrl(event.conversation),
    });
  }
}
