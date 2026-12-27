import { randomBytes } from 'node:crypto';

import { sourcingIntakeTransition } from '@cvc/shared';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { mapWriteConflict } from '../sourcing-ops/sourcing-write';
import type { SelectQuoteInput } from './sourcing-requests.dto';
import { SourcingRequestsService } from './sourcing-requests.service';

// P4.10 — buyer compares quotes and selects one. Selection is idempotent:
// repeating it with the same quote returns the existing order, while a
// different quote after selection is rejected. Converting a quote opens the
// order and its Deal Room in a single transaction.
function changedBoard(): never {
  throw new ConflictException({
    code: 'SOURCING_VERSION_CONFLICT',
    message: 'Bảng phương án đã thay đổi. Kiểm tra lại trước khi chọn.',
    details: { reload: true },
  });
}
@Injectable()
export class QuoteSelectionService {
  private readonly logger = new Logger(QuoteSelectionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly requests: SourcingRequestsService,
    private readonly realtime: RealtimeService,
  ) {}

  async selectPublishedOption(
    buyer: AccessPayload,
    requestId: string,
    proposalId: string,
    boardVersion?: number,
  ) {
    const result = await this.prisma
      .$transaction(async (tx) => {
        // Use the publication lock first so a send and a choice cannot cross.
        await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
        const selectedAt = new Date();
        const claimed = await tx.sourcingRequest.updateMany({
          where: {
            id: requestId,
            buyerId: buyer.sub,
            deletedAt: null,
            status: { in: ['OPEN', 'QUOTED'] },
            OR: [{ expiresAt: null }, { expiresAt: { gt: selectedAt } }],
            dealRoom: null,
          },
          data: { status: 'CONVERTED' },
        });
        const request = await tx.sourcingRequest.findFirst({
          where: { id: requestId, buyerId: buyer.sub, deletedAt: null },
          include: { intakeSheet: true, dealRoom: { select: { id: true, orderId: true } } },
        });
        if (!request) throw new NotFoundException('Request not found');
        const flow = await tx.sourcingLifecycle.findUnique({ where: { requestId } });
        if ((flow?.boardVersion || undefined) !== boardVersion) changedBoard();
        const option = await tx.sourcingOptionProposal.findFirst({
          where: { id: proposalId, requestId, status: { in: ['PUBLISHED', 'SELECTED'] } },
          include: { warehouseSupplier: true },
        });
        if (!option) throw new NotFoundException('Option not found');
        if (!claimed.count) {
          if (option.status === 'SELECTED' && request.dealRoom?.orderId)
            return {
              orderId: request.dealRoom.orderId,
              roomId: request.dealRoom.id,
              accounts: [],
              memberIds: [],
              requestNo: request.requestNo,
            };
          throw new ConflictException('Request is no longer available');
        }

        let unitPrice = option.displayUnitPriceVnd;
        if (flow?.boardVersion) {
          const snapshot = await tx.sourcingRevision.findFirst({
            where: {
              requestId,
              proposalId,
              kind: 'PUBLICATION',
              members: {
                some: {
                  batch: {
                    boardVersion: flow.boardVersion,
                    target: 'BUYER',
                    confirmedAt: { not: null },
                  },
                },
              },
            },
          });
          if (
            !snapshot?.unitPriceVnd ||
            !snapshot.unitPriceVnd.equals(option.displayUnitPriceVnd) ||
            !option.publishedAt
          )
            changedBoard();
          unitPrice = snapshot.unitPriceVnd;
          const blocked = await tx.sourcingIssue.count({
            where: {
              requestId,
              AND: [
                { OR: [{ optionId: null }, { optionId: snapshot?.optionId }] },
                { OR: [{ replyId: null }, { correctedInId: null }] },
              ],
            },
          });
          if (blocked)
            throw new ConflictException({
              code: 'SOURCING_VERSION_CONFLICT',
              message: 'Tải lại bảng báo giá và kiểm tra trước khi chọn.',
              details: { reload: true },
            });
          const locked = await tx.sourcingLifecycle.updateMany({
            where: {
              requestId,
              revision: flow.revision,
              boardVersion: flow.boardVersion,
              selectedRevisionId: null,
            },
            data: {
              selectedRevisionId: snapshot.id,
              selectedById: buyer.sub,
              selectedAt,
              revision: { increment: 1 },
            },
          });
          if (!locked.count) changedBoard();
        }
        const sheet = request.intakeSheet;
        const support =
          sheet?.claimedByVnUserId ?? request.assignedToId ?? option.publishedByUserId;
        if (
          !sheet ||
          !support ||
          !option.warehouseSupplier ||
          !sourcingIntakeTransition(sheet.status, 'DEAL_ROOM_OPENED', { role: 'buyer' }).ok
        )
          throw new ConflictException('Option is no longer available');
        let supplierId = option.warehouseSupplier.supplierId;
        if (!supplierId) {
          // An order requires a supplier entity. Guest factories have no user account.
          const supplier = await tx.supplier.create({
            data: { name: option.optionLabel, province: option.warehouseSupplier.province },
          });
          const linked = await tx.warehouseSupplier.updateMany({
            where: { id: option.warehouseSupplier.id, supplierId: null },
            data: { supplierId: supplier.id },
          });
          if (!linked.count) throw new ConflictException('Supplier changed. Please retry.');
          supplierId = supplier.id;
        }
        const accounts = await tx.supplierAccount.findMany({
          where: { supplierId, status: 'ACTIVE', user: { status: 'ACTIVE' } },
          select: { userId: true },
        });
        const order = await tx.order.create({
          data: {
            orderNo: `CVC-ORD-${randomBytes(5).toString('hex').toUpperCase()}`,
            sourcingRequestId: requestId,
            buyerId: buyer.sub,
            supplierId,
            status: 'NEGOTIATING',
            currency: 'VND',
            totalAmount: unitPrice.mul(request.quantity ?? option.moq),
            stageLogs: {
              create: {
                stageIndex: 0,
                status: 'NEGOTIATING',
                actorId: buyer.sub,
                note: 'Selected published option',
              },
            },
          },
        });
        const members = [
          { userId: buyer.sub, role: 'buyer' },
          { userId: support, role: 'sales' },
          ...accounts.map((a) => ({ userId: a.userId, role: 'supplier' })),
        ];
        const room = await tx.dealRoom.create({
          data: {
            orderId: order.id,
            sourcingRequestId: requestId,
            title: request.title,
            members: { create: members },
          },
        });
        await tx.sourcingIntakeSheet.update({
          where: { requestId },
          data: { status: 'DEAL_ROOM_OPENED' },
        });
        await tx.sourcingOptionProposal.update({
          where: { id: proposalId },
          data: { status: 'SELECTED', selectedAt },
        });
        await tx.sourcingOptionProposal.updateMany({
          where: { requestId, status: 'PUBLISHED' },
          data: { status: 'SUPERSEDED' },
        });
        return {
          orderId: order.id,
          roomId: room.id,
          accounts,
          memberIds: members.map((m) => m.userId),
          requestNo: request.requestNo,
        };
      })
      .catch(mapWriteConflict);
    await Promise.all(
      result.memberIds.map((id) => this.realtime.grantDealRoomAccess(result.roomId, id)),
    );
    await Promise.all(
      result.accounts.map((a) =>
        this.notifications.emit('sourcing.room_invitation', a.userId, {
          requestNo: result.requestNo,
          dealRoomId: result.roomId,
          orderId: result.orderId,
        }),
      ),
    );
    return { orderId: result.orderId, dealRoomId: result.roomId };
  }

  // Compare columns: unit price, MOQ, lead time, validity (DoD).
  async listQuotes(buyer: AccessPayload, requestId: string) {
    await this.requests.expireDue();
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id: requestId, buyerId: buyer.sub, deletedAt: null },
      select: {
        id: true,
        requestNo: true,
        title: true,
        quantity: true,
        currency: true,
        expiresAt: true,
        status: true,
        selection: { select: { quoteId: true } },
      },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');

    // Quotes past their own validity are shown as EXPIRED and cannot be chosen.
    await this.prisma.quote.updateMany({
      where: { requestId, status: 'SUBMITTED', validUntil: { lt: new Date() } },
      data: { status: 'EXPIRED' },
    });
    const quotes = await this.prisma.quote.findMany({
      where: { requestId, status: { in: ['SUBMITTED', 'SELECTED', 'REJECTED', 'EXPIRED'] } },
      orderBy: [{ unitPrice: 'asc' }, { createdAt: 'asc' }],
      include: { supplier: { select: { id: true, name: true } } },
    });
    return {
      request: {
        id: request.id,
        requestNo: request.requestNo,
        title: request.title,
        quantity: request.quantity,
        currency: request.currency,
        expiresAt: request.expiresAt,
        status: request.status,
        selectedQuoteId: request.selection?.quoteId ?? null,
      },
      quotes: quotes.map((quote) => ({
        id: quote.id,
        supplier: quote.supplier,
        unitPrice: quote.unitPrice,
        currency: quote.currency,
        moq: quote.moq,
        leadTimeDays: quote.leadTimeDays,
        validUntil: quote.validUntil,
        deliveryTerms: quote.deliveryTerms,
        note: quote.note,
        status: quote.status,
        createdAt: quote.createdAt,
        updatedAt: quote.updatedAt,
      })),
    };
  }

  async selectQuote(buyer: AccessPayload, requestId: string, input: SelectQuoteInput) {
    await this.requests.expireDue();
    const request = await this.prisma.sourcingRequest.findFirst({
      where: { id: requestId, buyerId: buyer.sub, deletedAt: null },
      select: {
        id: true,
        requestNo: true,
        title: true,
        quantity: true,
        status: true,
        assignedToId: true,
        selection: { select: { id: true, quoteId: true } },
      },
    });
    if (!request) throw new NotFoundException('Yêu cầu không tồn tại.');

    // DoD: selecting twice creates one order (same quote → same order).
    if (request.selection) {
      if (request.selection.quoteId === input.quoteId) {
        return this.buildResponse(requestId, request.selection.id, input.quoteId, true);
      }
      throw new ConflictException('Yêu cầu đã chọn một báo giá khác.');
    }
    if (request.status !== 'OPEN' && request.status !== 'QUOTED') {
      throw new ConflictException('Yêu cầu không còn nhận báo giá.');
    }

    const quote = await this.prisma.quote.findFirst({
      where: { id: input.quoteId, requestId },
      select: {
        id: true,
        supplierId: true,
        unitPrice: true,
        currency: true,
        moq: true,
        status: true,
        validUntil: true,
      },
    });
    if (!quote) throw new NotFoundException('Báo giá không tồn tại.');
    if (quote.status !== 'SUBMITTED') {
      throw new ConflictException('Báo giá không còn hiệu lực để chọn.');
    }
    if (quote.validUntil && quote.validUntil.getTime() <= Date.now()) {
      await this.prisma.quote.update({
        where: { id: quote.id },
        data: { status: 'EXPIRED' },
      });
      throw new ConflictException('Báo giá đã hết hiệu lực.');
    }

    const quantity = request.quantity ?? quote.moq;
    const totalAmount = new Prisma.Decimal(quote.unitPrice).mul(quantity);

    let created: {
      selectionId: string;
      orderId: string;
      dealRoomId: string;
      memberIds: string[];
    };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const selection = await tx.quoteSelection.create({
          data: {
            requestId,
            quoteId: quote.id,
            decidedById: buyer.sub,
            note: input.note,
          },
        });
        await tx.quote.update({
          where: { id: quote.id },
          data: { status: 'SELECTED', selectedAt: new Date() },
        });
        await tx.quote.updateMany({
          where: { requestId, id: { not: quote.id }, status: 'SUBMITTED' },
          data: { status: 'REJECTED' },
        });
        await tx.sourcingRequest.update({
          where: { id: requestId },
          data: { status: 'CONVERTED' },
        });

        const order = await tx.order.create({
          data: {
            orderNo: `CVC-ORD-${randomBytes(5).toString('hex').toUpperCase()}`,
            buyerId: buyer.sub,
            supplierId: quote.supplierId,
            sourcingRequestId: requestId,
            selectedQuoteId: quote.id,
            status: 'NEGOTIATING',
            stageIndex: 0,
            totalAmount,
            currency: quote.currency,
            note: input.note,
          },
          select: { id: true },
        });
        await tx.orderStageLog.create({
          data: {
            orderId: order.id,
            stageIndex: 0,
            status: 'NEGOTIATING',
            actorId: buyer.sub,
            note: 'Chọn báo giá và tạo đơn',
          },
        });

        // Reuse the RFQ room when it already exists (e.g. concierge), else open
        // a new room tied to both the order and the RFQ.
        const existingRoom = await tx.dealRoom.findUnique({
          where: { sourcingRequestId: requestId },
          select: { id: true },
        });
        const room = existingRoom
          ? await tx.dealRoom.update({
              where: { id: existingRoom.id },
              data: { orderId: order.id },
              select: { id: true },
            })
          : await tx.dealRoom.create({
              data: {
                orderId: order.id,
                sourcingRequestId: requestId,
                title: request.title,
                status: 'OPEN',
              },
              select: { id: true },
            });

        const members = new Map<string, string>();
        members.set(buyer.sub, 'buyer');
        if (request.assignedToId) members.set(request.assignedToId, 'sales');
        const accounts = await tx.supplierAccount.findMany({
          where: { supplierId: quote.supplierId },
          select: { userId: true },
        });
        for (const account of accounts) members.set(account.userId, 'supplier');
        for (const [userId, role] of members) {
          await tx.dealRoomMember.upsert({
            where: { roomId_userId: { roomId: room.id, userId } },
            create: { roomId: room.id, userId, role },
            update: {},
          });
        }
        return {
          selectionId: selection.id,
          orderId: order.id,
          dealRoomId: room.id,
          memberIds: [...members.keys()],
        };
      });
    } catch (error) {
      // Concurrent double-select: the second transaction hits the unique
      // requestId key. Same quote stays idempotent, a different one conflicts.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const selection = await this.prisma.quoteSelection.findUnique({
          where: { requestId },
          select: { id: true, quoteId: true },
        });
        if (selection?.quoteId === input.quoteId) {
          return this.buildResponse(requestId, selection.id, input.quoteId, true);
        }
        throw new ConflictException('Yêu cầu đã chọn một báo giá khác.');
      }
      throw error;
    }

    await this.notifySelection(requestId, request.requestNo, request.title, quote.supplierId);
    // P4.12: room members may join the realtime room right away.
    await Promise.all(
      created.memberIds.map((userId) =>
        this.realtime.grantDealRoomAccess(created.dealRoomId, userId),
      ),
    );

    this.logger.log(
      { requestId, quoteId: quote.id, orderId: created.orderId, buyerId: buyer.sub },
      'quote selected',
    );
    return this.buildResponse(requestId, created.selectionId, quote.id, false);
  }

  // ---------------------------------------------------------------- helpers

  private async notifySelection(
    requestId: string,
    requestNo: string,
    title: string,
    winnerSupplierId: string,
  ): Promise<void> {
    const order = await this.prisma.order.findFirst({
      where: { sourcingRequestId: requestId },
      select: { orderNo: true, totalAmount: true, currency: true },
    });
    const winnerAccounts = await this.prisma.supplierAccount.findMany({
      where: { supplierId: winnerSupplierId },
      select: { userId: true },
    });
    for (const account of winnerAccounts) {
      await this.notifications.emit('sourcing.quote_selected', account.userId, {
        requestNo,
        title,
        orderNo: order?.orderNo,
        totalAmount: order?.totalAmount?.toString(),
        currency: order?.currency,
      });
    }
    const rejected = await this.prisma.quote.findMany({
      where: { requestId, status: 'REJECTED' },
      select: {
        supplierId: true,
        supplier: { select: { accounts: { select: { userId: true } } } },
      },
    });
    for (const quote of rejected) {
      if (quote.supplierId === winnerSupplierId) continue;
      for (const account of quote.supplier.accounts) {
        await this.notifications.emit('sourcing.quote_rejected', account.userId, {
          requestNo,
          title,
        });
      }
    }
  }

  private async buildResponse(
    requestId: string,
    selectionId: string,
    quoteId: string,
    idempotent: boolean,
  ) {
    const [order, room] = await Promise.all([
      this.prisma.order.findFirst({
        where: { sourcingRequestId: requestId },
        select: {
          id: true,
          orderNo: true,
          status: true,
          stageIndex: true,
          totalAmount: true,
          currency: true,
          createdAt: true,
        },
      }),
      this.prisma.dealRoom.findUnique({
        where: { sourcingRequestId: requestId },
        select: { id: true },
      }),
    ]);
    return {
      selectionId,
      requestId,
      quoteId,
      order,
      dealRoomId: room?.id ?? null,
      idempotent,
    };
  }
}
