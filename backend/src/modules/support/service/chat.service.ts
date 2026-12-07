/**
 * Layer service (HC-45): booking chat between a customer and the technician assigned to it.
 * Every method checks access first and answers NOT_FOUND to anyone outside the chat, so booking ids
 * cannot be probed. Spec: docs/specs/booking-chat.md.
 */
import { Injectable, Logger } from '@nestjs/common';
import {
  ChatMessage,
  ChatMessagePage,
  ChatMessagesQuery,
  ChatReadEvent,
  ChatSummary,
  ChatUnreadCount,
  ServerEvent,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { BookingQueryService } from '../../booking';
import { RealtimeService } from '../../realtime';
import { ChatAccess, resolveChatAccess } from '../domain/chat-access';
import { maskContactInfo } from '../domain/chat-mask';
import { toChatMessage } from '../mapper/chat-message.mapper';
import { ChatMessageRepository, ChatScope } from '../repository/chat-message.repository';

interface Chat extends ChatAccess {
  scope: ChatScope;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly messages: ChatMessageRepository,
    private readonly bookings: BookingQueryService,
    private readonly realtime: RealtimeService,
  ) {}

  async getChat(userId: string, bookingId: string): Promise<ChatSummary> {
    const chat = await this.open(userId, bookingId);
    return {
      bookingId: chat.scope.bookingId,
      mode: chat.mode,
      unreadCount: await this.messages.countUnread(chat.scope, chat.role),
    };
  }

  async listMessages(
    userId: string,
    bookingId: string,
    query: ChatMessagesQuery,
  ): Promise<ChatMessagePage> {
    const chat = await this.open(userId, bookingId);
    const before = query.before ? await this.findMessage(chat, query.before) : null;
    const rows = await this.messages.listNewestFirst(chat.scope, query.limit + 1, before);
    const items = rows.slice(0, query.limit).map(toChatMessage);
    return {
      items,
      nextCursor: rows.length > query.limit ? items[items.length - 1].id : null,
    };
  }

  async send(userId: string, bookingId: string, body: string): Promise<ChatMessage> {
    const chat = await this.open(userId, bookingId);
    if (chat.mode !== 'OPEN') {
      throw AppException.conflict(
        'CHAT_READ_ONLY',
        'Cuộc trò chuyện đã đóng, bạn chỉ xem lại được tin cũ',
      );
    }

    const masked = maskContactInfo(body);
    const message = toChatMessage(
      await this.messages.create({
        ...chat.scope,
        senderId: userId,
        senderRole: chat.role,
        body: masked.text,
        maskedKinds: masked.kinds,
      }),
    );
    this.publish(chat, ServerEvent.CHAT_MESSAGE_CREATED, message);
    return message;
  }

  /** Marks the other side's messages up to `upToMessageId` as read. Allowed in read-only chats. */
  async markRead(
    userId: string,
    bookingId: string,
    upToMessageId: string,
  ): Promise<ChatUnreadCount> {
    const chat = await this.open(userId, bookingId);
    const upTo = await this.findMessage(chat, upToMessageId);
    const readAt = new Date();
    if ((await this.messages.markReadUpTo(chat.scope, chat.role, upTo, readAt)) > 0) {
      const event: ChatReadEvent = {
        bookingId: chat.scope.bookingId,
        readerRole: chat.role,
        upToMessageId: upTo.id,
        readAt: readAt.toISOString(),
      };
      this.publish(chat, ServerEvent.CHAT_READ, event);
    }
    return { unreadCount: await this.messages.countUnread(chat.scope, chat.role) };
  }

  /** Messages in which the user tried to share a phone number or a social link, all bookings. */
  getContactViolationCount(userId: string): Promise<number> {
    return this.messages.countMaskedBySender(userId);
  }

  private async open(userId: string, bookingId: string): Promise<Chat> {
    const id = bookingId.toLowerCase();
    const access = resolveChatAccess(await this.bookings.getChatContext(id), userId, new Date());
    if (!access) throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
    return { ...access, scope: { bookingId: id, technicianId: access.technicianId } };
  }

  private async findMessage(chat: Chat, messageId: string) {
    const message = await this.messages.findInChat(chat.scope, messageId);
    if (!message) throw AppException.notFound('Không tìm thấy tin nhắn');
    return message;
  }

  /**
   * Both participants, every device: the sender's other devices need the message too. The message
   * is already saved, so a failed emit is only logged: clients reload over REST.
   */
  private publish(chat: Chat, event: ServerEvent, payload: object): void {
    try {
      this.realtime.emitToUser(chat.customerId, event, payload);
      this.realtime.emitToUser(chat.technicianId, event, payload);
    } catch (err) {
      this.logger.warn(`Could not emit ${event}: ${(err as Error).message}`);
    }
  }
}
