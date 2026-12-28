import type { MessageTeam } from '../message-teams';

export type ConversationKey = { withUserId: string } | { team: MessageTeam };

export class ConversationReadEvent {
  static readonly channel = 'message.conversation-read';

  constructor(
    readonly readerId: string,
    readonly conversation: ConversationKey,
  ) {}
}
