import { BadRequestException, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository, SelectQueryBuilder } from 'typeorm';
import { BaseCrudService } from 'common/services/crud.service';
import { IPagination } from 'common/response-format';
import { actionModuleOf } from './action-module';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { MarkNotificationsReadDto } from './dto/mark-notifications-read.dto';
import { QueryNotificationsDto } from './dto/query-notifications.dto';
import { UpdateNotificationDto } from './dto/update-notification.dto';
import { Notification } from './entities/notification.entity';
import { NotificationPriority } from './enums/notification-priority.enum';
import { NotificationStatus } from './enums/notification-status.enum';
import { NotificationType } from './enums/notification-type.enum';
import { NotificationCreatedEvent } from './events/notification-created.event';
import { paginate } from 'common/pagination';

const URGENT_PRIORITIES = [
  NotificationPriority.CRITICAL,
  NotificationPriority.HIGH,
];
const ROUTINE_PRIORITIES = [
  NotificationPriority.NORMAL,
  NotificationPriority.LOW,
];
const URGENT_LIMIT = 20;
const URL_LIMIT = 200;
const MODULE = actionModuleOf('n."actionUrl"');

const DIGEST_SELECT = {
  id: true,
  title: true,
  body: true,
  actionUrl: true,
  type: true,
  priority: true,
  createdAt: true,
} as const;

type DigestField = keyof typeof DIGEST_SELECT;

const DIGEST_FIELDS = Object.keys(DIGEST_SELECT) as DigestField[];

export type NotificationDigest = Pick<Notification, DigestField>;

export interface NotificationGroup {
  module: string;
  count: number;
  latest: NotificationDigest;
}

export interface NotificationSummary {
  unread: number;
  urgent: NotificationDigest[];
  groups: NotificationGroup[];
  byModule: Record<string, number>;
  urls: string[];
}

interface GroupRow extends NotificationDigest {
  module: string;
  count: string;
}

@Injectable()
export class NotificationsService extends BaseCrudService<Notification> {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationsRepository: Repository<Notification>,
    private readonly eventEmitter: EventEmitter2,
  ) {
    super(notificationsRepository);
  }

  override async create(dto: CreateNotificationDto): Promise<Notification> {
    const notification = this.notificationsRepository.create({
      userId: dto.userId,
      type: dto.type,
      channel: dto.channel,
      priority: dto.priority,
      status: NotificationStatus.UNREAD,
      title: dto.title.trim(),
      body: dto.body.trim(),
      actionUrl: dto.actionUrl ?? null,
      resourceType: dto.resourceType ?? null,
      resourceId: dto.resourceId ?? null,
    });
    const saved = await this.notificationsRepository.save(notification);
    this.eventEmitter.emit(
      NotificationCreatedEvent.name,
      new NotificationCreatedEvent(saved),
    );
    return saved;
  }

  search(query: QueryNotificationsDto): Promise<IPagination<Notification>> {
    const sortOrder = query.sortOrder ?? 'DESC';

    const qb = this.notificationsRepository.createQueryBuilder('notification');
    if (query.userId)
      qb.andWhere('notification.userId = :userId', { userId: query.userId });
    if (query.status)
      qb.andWhere('notification.status = :status', { status: query.status });
    if (query.type)
      qb.andWhere('notification.type = :type', { type: query.type });
    if (query.priority) {
      qb.andWhere('notification.priority = :priority', {
        priority: query.priority,
      });
    }

    return paginate(
      qb
        .orderBy('notification.createdAt', sortOrder)
        .addOrderBy('notification.id', sortOrder),
      query,
    );
  }

  async findForUser(
    userId: string,
    query: QueryNotificationsDto,
  ): Promise<IPagination<Notification>> {
    return this.search({ ...query, userId });
  }

  async countUnread(userId: string): Promise<{ unread: number }> {
    const unread = await this.notificationsRepository.count({
      where: { userId, status: NotificationStatus.UNREAD },
    });
    return { unread };
  }

  async summary(userId: string): Promise<NotificationSummary> {
    const [{ unread }, urgent, groups, byModule, urls] = await Promise.all([
      this.countUnread(userId),
      this.urgentDigests(userId),
      this.routineGroups(userId),
      this.unreadByModule(userId),
      this.unreadUrls(userId),
    ]);
    return { unread, urgent, groups, byModule, urls };
  }

  async markAsRead(id: string, userId: string): Promise<Notification> {
    const notification = await this.findOne(id);
    if (notification.userId !== userId) {
      throw new BadRequestException(
        'Notification does not belong to this user',
      );
    }
    if (notification.status === NotificationStatus.UNREAD) {
      notification.status = NotificationStatus.READ;
      notification.readAt = new Date();
      await this.notificationsRepository.save(notification);
    }
    return notification;
  }

  markAllAsRead(userId: string): Promise<{ updated: number }> {
    return this.markUnreadAsRead(userId, {});
  }

  async markMatchingAsRead(
    userId: string,
    filter: MarkNotificationsReadDto,
  ): Promise<{ updated: number }> {
    if (
      !filter.actionUrl &&
      !filter.module &&
      !filter.type &&
      !filter.priorities?.length
    ) {
      throw new BadRequestException(
        'Choose which notifications to mark as read: actionUrl, module, type or priorities',
      );
    }
    return this.markUnreadAsRead(userId, filter);
  }

  async archive(id: string, userId: string): Promise<Notification> {
    const notification = await this.findOne(id);
    if (notification.userId !== userId) {
      throw new BadRequestException(
        'Notification does not belong to this user',
      );
    }
    notification.status = NotificationStatus.ARCHIVED;
    return this.notificationsRepository.save(notification);
  }

  override async update(
    id: string,
    dto: UpdateNotificationDto,
  ): Promise<Notification> {
    return super.update(id, dto);
  }

  private async markUnreadAsRead(
    userId: string,
    filter: MarkNotificationsReadDto,
  ): Promise<{ updated: number }> {
    const query = this.notificationsRepository
      .createQueryBuilder()
      .update()
      .set({ status: NotificationStatus.READ, readAt: new Date() })
      .where({ userId, status: NotificationStatus.UNREAD });
    if (filter.actionUrl) query.andWhere({ actionUrl: filter.actionUrl });
    if (filter.type) query.andWhere({ type: filter.type });
    if (filter.priorities?.length) {
      query.andWhere({ priority: In(filter.priorities) });
    }
    if (filter.module) {
      query.andWhere(`${actionModuleOf('"actionUrl"')} = :module`, {
        module: filter.module,
      });
    }
    const result = await query.execute();
    return { updated: result.affected ?? 0 };
  }

  private unreadQuery(userId: string): SelectQueryBuilder<Notification> {
    return this.notificationsRepository
      .createQueryBuilder('n')
      .where('n.userId = :userId', { userId })
      .andWhere('n.status = :unread', { unread: NotificationStatus.UNREAD });
  }

  private unreadUpdatesQuery(userId: string): SelectQueryBuilder<Notification> {
    return this.unreadQuery(userId).andWhere('n.type <> :message', {
      message: NotificationType.MESSAGE,
    });
  }

  private urgentDigests(userId: string): Promise<NotificationDigest[]> {
    return this.notificationsRepository.find({
      where: {
        userId,
        status: NotificationStatus.UNREAD,
        type: Not(NotificationType.MESSAGE),
        priority: In(URGENT_PRIORITIES),
      },
      select: DIGEST_SELECT,
      order: { createdAt: 'DESC', id: 'DESC' },
      take: URGENT_LIMIT,
    });
  }

  private async routineGroups(userId: string): Promise<NotificationGroup[]> {
    const query = this.unreadUpdatesQuery(userId)
      .andWhere('n.priority IN (:...routine)', { routine: ROUTINE_PRIORITIES })
      .select(MODULE, 'module')
      .addSelect(`COUNT(*) OVER (PARTITION BY ${MODULE})`, 'count');
    for (const field of DIGEST_FIELDS) query.addSelect(`n.${field}`, field);
    const rows = await query
      .distinctOn(['module'])
      .orderBy('module')
      .addOrderBy('n.createdAt', 'DESC')
      .addOrderBy('n.id', 'DESC')
      .getRawMany<GroupRow>();
    return rows
      .map(({ module, count, ...latest }) => ({
        module,
        count: Number(count),
        latest,
      }))
      .sort(
        (a, b) => b.latest.createdAt.getTime() - a.latest.createdAt.getTime(),
      );
  }

  private async unreadByModule(
    userId: string,
  ): Promise<Record<string, number>> {
    const rows = await this.unreadUpdatesQuery(userId)
      .select(MODULE, 'module')
      .addSelect('COUNT(*)', 'count')
      .groupBy('module')
      .getRawMany<{ module: string; count: string }>();
    return Object.fromEntries(
      rows.map(({ module, count }) => [module, Number(count)]),
    );
  }

  private async unreadUrls(userId: string): Promise<string[]> {
    const rows = await this.unreadQuery(userId)
      .andWhere('n.actionUrl IS NOT NULL')
      .select('n.actionUrl', 'actionUrl')
      .groupBy('n.actionUrl')
      .orderBy('MAX(n.createdAt)', 'DESC')
      .limit(URL_LIMIT)
      .getRawMany<{ actionUrl: string }>();
    return rows.map(({ actionUrl }) => actionUrl);
  }
}
