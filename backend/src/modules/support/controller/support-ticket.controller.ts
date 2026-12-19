import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  SupportMessage,
  SupportMessagePage,
  SupportTicket,
  SupportTicketPage,
} from '@homecare/shared';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import {
  CreateSupportTicketDto,
  SendSupportMessageDto,
  SupportMessagesQueryDto,
  SupportTicketsQueryDto,
} from '../dto/support-ticket.dto';
import { SupportTicketService } from '../service/support-ticket.service';

/**
 * Layer controller (HC-59). Support tickets: customers (app) see their own, staff (ADMIN, web
 * console) see all. Other roles get 403; another customer's ticket gives NOT_FOUND.
 */
@Roles('CUSTOMER', 'ADMIN')
@ApiTags('support')
@ApiBearerAuth()
@Controller('support/tickets')
export class SupportTicketController {
  constructor(private readonly tickets: SupportTicketService) {}

  @Post()
  @Roles('CUSTOMER')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSupportTicketDto,
  ): Promise<SupportTicket> {
    return this.tickets.create(user.id, dto);
  }

  /** Customer: own tickets. Staff: all tickets; `status=WAITING_STAFF` is the queue. */
  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SupportTicketsQueryDto,
  ): Promise<SupportTicketPage> {
    return this.tickets.list(user, query);
  }

  @Get(':ticketId')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ): Promise<SupportTicket> {
    return this.tickets.get(user, ticketId);
  }

  @Get(':ticketId/messages')
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
    @Query() query: SupportMessagesQueryDto,
  ): Promise<SupportMessagePage> {
    return this.tickets.listMessages(user, ticketId, query);
  }

  /** Staff: the first message takes the ticket over (IN_PROGRESS, the bot stops). */
  @Post(':ticketId/messages')
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
    @Body() dto: SendSupportMessageDto,
  ): Promise<SupportMessage> {
    return this.tickets.send(user, ticketId, dto.body);
  }

  /** "Gặp nhân viên": moves a ticket the bot is handling to the staff queue. */
  @Post(':ticketId/handoff')
  @Roles('CUSTOMER')
  @HttpCode(HttpStatus.OK)
  requestStaff(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ): Promise<SupportTicket> {
    return this.tickets.requestStaff(user, ticketId);
  }

  @Post(':ticketId/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId', new ParseUUIDPipe()) ticketId: string,
  ): Promise<SupportTicket> {
    return this.tickets.resolve(user, ticketId);
  }
}
