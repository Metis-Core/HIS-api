import type { ConversationKey } from 'src/messages/events/conversation-read.event';

export const conversationUrl = (conversation: ConversationKey): string =>
  'team' in conversation
    ? `/messages?team=${conversation.team}`
    : `/messages?with=${conversation.withUserId}`;
