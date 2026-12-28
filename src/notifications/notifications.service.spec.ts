import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In, Not } from 'typeorm';
import { Notification } from './entities/notification.entity';
import { NotificationPriority } from './enums/notification-priority.enum';
import { NotificationStatus } from './enums/notification-status.enum';
import { NotificationType } from './enums/notification-type.enum';
import { NotificationsService } from './notifications.service';

const selectQuery = (rows: object[]) => ({
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  addSelect: jest.fn().mockReturnThis(),
  distinctOn: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  groupBy: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  getRawMany: jest.fn().mockResolvedValue(rows),
});
const updateQuery = {
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  execute: jest.fn(),
};
const repository = {
  count: jest.fn(),
  find: jest.fn(),
  createQueryBuilder: jest.fn(),
};

const digest = (
  id: string,
  actionUrl: string | null,
  createdAt: string,
  priority = NotificationPriority.NORMAL,
) => ({
  id,
  title: `title ${id}`,
  body: `body ${id}`,
  actionUrl,
  type: NotificationType.LAB_ORDER,
  priority,
  createdAt: new Date(createdAt),
});

describe('NotificationsService', () => {
  let service: NotificationsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getRepositoryToken(Notification), useValue: repository },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('summarises what is unread: urgent items, routine groups newest first, counts per module and the pages they point to', async () => {
    const urgent = [
      digest(
        'u1',
        '/patients/p1',
        '2026-12-28T09:00:00Z',
        NotificationPriority.CRITICAL,
      ),
    ];
    repository.count.mockResolvedValue(9);
    repository.find.mockResolvedValue(urgent);
    repository.createQueryBuilder
      .mockReturnValueOnce(
        selectQuery([
          {
            module: 'lab',
            count: '3',
            ...digest('l1', '/lab', '2026-12-28T07:00:00Z'),
          },
          {
            module: 'general',
            count: '1',
            ...digest('g1', null, '2026-12-28T08:00:00Z'),
          },
        ]),
      )
      .mockReturnValueOnce(
        selectQuery([
          { module: 'lab', count: '4' },
          { module: 'general', count: '1' },
          { module: 'patients', count: '1' },
        ]),
      )
      .mockReturnValueOnce(
        selectQuery([
          { actionUrl: '/messages?with=u2' },
          { actionUrl: '/lab' },
        ]),
      );

    const summary = await service.summary('me');

    expect(summary).toEqual({
      unread: 9,
      urgent,
      groups: [
        {
          module: 'general',
          count: 1,
          latest: digest('g1', null, '2026-12-28T08:00:00Z'),
        },
        {
          module: 'lab',
          count: 3,
          latest: digest('l1', '/lab', '2026-12-28T07:00:00Z'),
        },
      ],
      byModule: { lab: 4, general: 1, patients: 1 },
      urls: ['/messages?with=u2', '/lab'],
    });
    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'me',
          status: NotificationStatus.UNREAD,
          type: Not(NotificationType.MESSAGE),
          priority: In([
            NotificationPriority.CRITICAL,
            NotificationPriority.HIGH,
          ]),
        },
        order: { createdAt: 'DESC', id: 'DESC' },
        take: 20,
      }),
    );
  });

  it('marks only the matching unread notifications read and says how many', async () => {
    repository.createQueryBuilder.mockReturnValue(updateQuery);
    updateQuery.execute.mockResolvedValue({ affected: 3 });

    const result = await service.markMatchingAsRead('me', {
      module: 'lab',
      priorities: [NotificationPriority.NORMAL, NotificationPriority.LOW],
    });

    expect(result).toEqual({ updated: 3 });
    expect(updateQuery.set).toHaveBeenCalledWith({
      status: NotificationStatus.READ,
      readAt: expect.any(Date) as Date,
    });
    expect(updateQuery.where).toHaveBeenCalledWith({
      userId: 'me',
      status: NotificationStatus.UNREAD,
    });
    expect(updateQuery.andWhere).toHaveBeenCalledWith({
      priority: In([NotificationPriority.NORMAL, NotificationPriority.LOW]),
    });
    expect(updateQuery.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('= :module'),
      { module: 'lab' },
    );
  });

  it('refuses to mark everything read when no filter is given', async () => {
    await expect(service.markMatchingAsRead('me', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('marks every unread notification read for read-all', async () => {
    repository.createQueryBuilder.mockReturnValue(updateQuery);
    updateQuery.execute.mockResolvedValue({ affected: 5 });

    const result = await service.markAllAsRead('me');

    expect(result).toEqual({ updated: 5 });
    expect(updateQuery.where).toHaveBeenCalledWith({
      userId: 'me',
      status: NotificationStatus.UNREAD,
    });
    expect(updateQuery.andWhere).not.toHaveBeenCalled();
  });
});
