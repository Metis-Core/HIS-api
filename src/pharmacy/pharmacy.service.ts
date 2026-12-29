import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { BaseCrudService } from 'common/services/crud.service';
import { IPagination } from 'common/response-format';
import { Department } from 'common/enums/department.enum';
import { commitThenEmit } from 'common/events/after-commit';
import { RequestContext } from 'core/request-context/request-context';
import { Consultation } from 'src/consultation/entities/consultation.entity';
import { InventoryStockService } from 'src/inventory/inventory-stock.service';
import { InventoryItem } from 'src/inventory/entities/inventory-item.entity';
import { InventoryTransaction } from 'src/inventory/entities/inventory-transaction.entity';
import { InventoryTransactionType } from 'src/inventory/enums/inventoryTransactionType.enum';
import { PatientsService } from 'src/patients/patients.service';
import { QueueEntriesService } from 'src/queue/queue-entries.service';
import { VisitIntenentsEnum } from 'src/queue/enums/visit-type.enum';
import { UsersService } from 'src/users/users.service';
import { CloseRemainingDto } from './dto/close-remaining.dto';
import { CreatePrescriptionDto } from './dto/create-prescription.dto';
import { DispensePrescriptionDto } from './dto/dispense-prescription.dto';
import { QueryPrescriptionsDto } from './dto/query-prescriptions.dto';
import { Dispense } from './entities/dispense.entity';
import { DispenseItem } from './entities/dispense-item.entity';
import { PrescriptionItem } from './entities/prescription-item.entity';
import { Prescription } from './entities/prescription.entity';
import { PrescriptionItemStatus } from './enums/prescription-item-status.enum';
import { PrescriptionStatus } from './enums/prescription-status.enum';
import type { DispensedLine } from './events/dispensed-line';
import { PrescriptionDispensedEvent } from './events/prescription-dispensed.event';
import { PrescriptionCancelledEvent } from './events/prescription-cancelled.event';
import { PrescriptionCreatedEvent } from './events/prescription-created.event';
import { PrescriptionRemainderClosedEvent } from './events/prescription-remainder-closed.event';
import { PaginationQueryDTO, paginate } from 'common/pagination';
import { wherePatientMatches } from 'common/utils/query-list';

const STILL_DUE = [
  PrescriptionItemStatus.PENDING,
  PrescriptionItemStatus.PARTIAL,
];

const OPEN_PRESCRIPTION = [
  PrescriptionStatus.PENDING,
  PrescriptionStatus.PARTIALLY_DISPENSED,
];

const dispensedLines = (items: readonly PrescriptionItem[]): DispensedLine[] =>
  items.map((line) => ({
    prescriptionItemId: line.id,
    name: line.item.name,
    dispensedQuantity: line.dispensedQuantity,
  }));

@Injectable()
export class PharmacyService extends BaseCrudService<Prescription> {
  private readonly logger = new Logger(PharmacyService.name);

  constructor(
    @InjectRepository(Prescription)
    private readonly prescriptionsRepository: Repository<Prescription>,
    @InjectRepository(PrescriptionItem)
    private readonly prescriptionItemsRepository: Repository<PrescriptionItem>,
    @InjectRepository(Dispense)
    private readonly dispensesRepository: Repository<Dispense>,
    @InjectRepository(InventoryItem)
    private readonly inventoryItemsRepository: Repository<InventoryItem>,
    private readonly patientsService: PatientsService,
    private readonly usersService: UsersService,
    private readonly stockService: InventoryStockService,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    private readonly queueEntries: QueueEntriesService,
  ) {
    super(prescriptionsRepository);
  }

  async createPrescription(
    dto: CreatePrescriptionDto,
    prescribedById: string,
  ): Promise<Prescription> {
    await this.patientsService.findOne(dto.patientId);
    await this.usersService.findOne(prescribedById);

    const itemIds = [...new Set(dto.items.map((i) => i.itemId))];
    if (itemIds.length !== dto.items.length) {
      throw new BadRequestException('Duplicate items in the prescription');
    }
    const items = await this.inventoryItemsRepository.find({
      where: { id: In(itemIds), isActive: true },
    });
    if (items.length !== itemIds.length) {
      throw new BadRequestException(
        'One or more items are invalid or inactive',
      );
    }

    const created = await this.dataSource.transaction(async (manager) => {
      const prescription = manager.create(Prescription, {
        patientId: dto.patientId,
        consultationId: dto.consultationId ?? null,
        prescribedById,
        status: PrescriptionStatus.PENDING,
        notes: dto.notes?.trim() ?? null,
      });
      const saved = await manager.save(prescription);

      const rows = dto.items.map((i) =>
        manager.create(PrescriptionItem, {
          prescriptionId: saved.id,
          itemId: i.itemId,
          dosage: i.dosage.trim(),
          frequency: i.frequency.trim(),
          duration: i.duration?.trim() ?? null,
          quantity: i.quantity,
          dispensedQuantity: 0,
          status: PrescriptionItemStatus.PENDING,
          instructions: i.instructions?.trim() ?? null,
        }),
      );
      await manager.save(rows);

      const full = await manager.findOneOrFail(Prescription, {
        where: { id: saved.id },
        relations: { items: { item: true }, patient: true, prescribedBy: true },
      });

      if (dto.visitId) {
        try {
          await this.queueEntries.ensureIntent(
            dto.visitId,
            VisitIntenentsEnum.PHARMACY,
          );
        } catch (err) {
          // Queue enqueue is best-effort; the prescription stands regardless.
          this.logger.warn(
            `Failed to enqueue visit ${dto.visitId} for pharmacy: ${(err as Error).message}`,
          );
        }
      }

      return full;
    });

    const visitId = dto.visitId ?? (await this.visitOf(created.consultationId));
    this.eventEmitter.emit(
      PrescriptionCreatedEvent.name,
      new PrescriptionCreatedEvent(
        created.id,
        created.patientId,
        prescribedById,
        created.items.length,
        visitId,
        created.items.map((line) => ({
          prescriptionItemId: line.id,
          name: line.item.name,
          quantity: line.quantity,
          unitPrice: line.item.unitPrice,
        })),
      ),
    );
    return created;
  }

  override async findOne(id: string): Promise<Prescription> {
    const prescription = await this.prescriptionsRepository.findOne({
      where: { id },
      relations: {
        items: { item: true },
        patient: true,
        prescribedBy: true,
        consultation: true,
      },
    });
    if (!prescription) {
      throw new NotFoundException('Prescription not found');
    }
    return prescription;
  }

  search(query: QueryPrescriptionsDto): Promise<IPagination<Prescription>> {
    const sortOrder = query.sortOrder ?? 'DESC';

    const qb = this.prescriptionsRepository
      .createQueryBuilder('prescription')
      .leftJoinAndSelect('prescription.patient', 'patient')
      .leftJoinAndSelect('prescription.items', 'items')
      .leftJoinAndSelect('items.item', 'item');

    if (query.patientId)
      qb.andWhere('prescription.patientId = :patientId', {
        patientId: query.patientId,
      });
    if (query.consultationId)
      qb.andWhere('prescription.consultationId = :consultationId', {
        consultationId: query.consultationId,
      });
    if (query.prescribedById)
      qb.andWhere('prescription.prescribedById = :prescribedById', {
        prescribedById: query.prescribedById,
      });
    if (query.status?.length)
      qb.andWhere('prescription.status IN (:...statuses)', {
        statuses: query.status,
      });
    wherePatientMatches(qb, 'patient', query.search);

    return paginate(
      qb
        .orderBy('prescription.createdAt', sortOrder)
        .addOrderBy('prescription.id', sortOrder),
      query,
    );
  }

  // Patient history grows for years, so it is paged newest-first like every other list.
  async findByPatient(
    patientId: string,
    query: PaginationQueryDTO = {},
  ): Promise<IPagination<Prescription>> {
    await this.patientsService.findOne(patientId);
    return this.findPage(
      {
        where: { patientId },
        relations: { items: { item: true } },
        order: { createdAt: 'DESC', id: 'DESC' },
      },
      query,
    );
  }

  async cancelPrescription(id: string, reason?: string): Promise<Prescription> {
    const prescription = await this.findOne(id);
    if (prescription.status === PrescriptionStatus.CANCELLED)
      return prescription;
    if (prescription.status === PrescriptionStatus.DISPENSED) {
      throw new BadRequestException(
        'Fully dispensed prescriptions cannot be cancelled',
      );
    }

    await this.dataSource.transaction(async (manager) => {
      prescription.status = PrescriptionStatus.CANCELLED;
      if (reason) prescription.notes = reason;
      await manager.save(prescription);
      await manager.update(
        PrescriptionItem,
        { prescriptionId: id, status: In(STILL_DUE) },
        { status: PrescriptionItemStatus.CANCELLED },
      );
    });
    this.eventEmitter.emit(
      PrescriptionCancelledEvent.channel,
      new PrescriptionCancelledEvent(id, dispensedLines(prescription.items)),
    );
    return this.findOne(id);
  }

  async closeRemaining(
    id: string,
    dto: CloseRemainingDto,
  ): Promise<Prescription> {
    const prescription = await this.findOne(id);
    if (prescription.status === PrescriptionStatus.CANCELLED) {
      throw new BadRequestException(
        'Cancelled prescriptions have nothing left to close',
      );
    }
    if (prescription.status === PrescriptionStatus.DISPENSED) {
      throw new BadRequestException(
        'Fully dispensed prescriptions have nothing left to close',
      );
    }
    if (!prescription.items.some((line) => STILL_DUE.includes(line.status))) {
      throw new BadRequestException(
        'Nothing is still due on this prescription',
      );
    }

    const closedById = RequestContext.getCurrentUserId() ?? null;
    await commitThenEmit(
      this.dataSource,
      this.eventEmitter,
      async (manager, after) => {
        await manager.update(
          PrescriptionItem,
          { prescriptionId: id, status: In(STILL_DUE) },
          {
            status: PrescriptionItemStatus.NOT_GIVEN,
            closedReason: dto.reason,
            closedAt: new Date(),
            closedById,
          },
        );
        const items = await manager.find(PrescriptionItem, {
          where: { prescriptionId: id },
          relations: { item: true },
        });
        const status = items.some((line) => line.dispensedQuantity > 0)
          ? PrescriptionStatus.DISPENSED
          : PrescriptionStatus.CANCELLED;
        await manager.update(Prescription, { id }, { status });
        await this.completePharmacyStageIfDone(manager, prescription);
        after.emit(
          PrescriptionRemainderClosedEvent.channel,
          new PrescriptionRemainderClosedEvent(
            id,
            prescription.patientId,
            closedById,
            dto.reason,
            dispensedLines(items),
          ),
        );
      },
    );
    return this.findOne(id);
  }

  private async visitOf(
    consultationId: string | null,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<string | null> {
    if (!consultationId) return null;
    const consultation = await manager.findOne(Consultation, {
      where: { id: consultationId },
      select: { id: true, visitId: true },
    });
    return consultation?.visitId ?? null;
  }

  private async completePharmacyStageIfDone(
    manager: EntityManager,
    prescription: Prescription,
  ): Promise<void> {
    const visitId = await this.visitOf(prescription.consultationId, manager);
    if (!visitId) return;
    const open = await manager.count(Prescription, {
      where: {
        id: Not(prescription.id),
        status: In(OPEN_PRESCRIPTION),
        consultation: { visitId },
      },
    });
    if (open === 0) {
      await this.queueEntries.completeCurrentFor(
        visitId,
        Department.MAIN_PHARMACY,
      );
    }
  }

  async dispense(
    prescriptionId: string,
    dto: DispensePrescriptionDto,
    dispensedById: string,
  ): Promise<Dispense> {
    const prescription = await this.findOne(prescriptionId);
    if (prescription.status === PrescriptionStatus.CANCELLED) {
      throw new BadRequestException(
        'Cancelled prescriptions cannot be dispensed',
      );
    }
    if (prescription.status === PrescriptionStatus.DISPENSED) {
      throw new BadRequestException('Prescription already fully dispensed');
    }

    const itemMap = new Map(prescription.items.map((i) => [i.id, i]));
    for (const row of dto.items) {
      const pi = itemMap.get(row.prescriptionItemId);
      if (!pi) {
        throw new BadRequestException(
          'Prescription item does not belong to this prescription',
        );
      }
      const remaining = pi.quantity - pi.dispensedQuantity;
      if (row.quantity > remaining) {
        throw new BadRequestException(
          `Only ${remaining} of ${pi.item.name} is still due`,
        );
      }
    }

    const issued: InventoryTransaction[] = [];

    const result = await this.dataSource.transaction(async (manager) => {
      const dispense = manager.create(Dispense, {
        prescriptionId,
        dispensedById,
        storeId: dto.storeId,
        notes: dto.notes?.trim() ?? null,
      });
      const savedDispense = await manager.save(dispense);

      const dispenseItems: DispenseItem[] = [];
      for (const row of dto.items) {
        const pi = itemMap.get(row.prescriptionItemId)!;
        const dispenseItem = manager.create(DispenseItem, {
          dispenseId: savedDispense.id,
          prescriptionItemId: pi.id,
          quantity: row.quantity,
        });
        dispenseItems.push(dispenseItem);

        pi.dispensedQuantity += row.quantity;
        pi.status =
          pi.dispensedQuantity >= pi.quantity
            ? PrescriptionItemStatus.DISPENSED
            : PrescriptionItemStatus.PARTIAL;
        await manager.save(pi);

        const txn = await this.stockService.recordTransaction(
          {
            storeId: dto.storeId,
            itemId: pi.itemId,
            type: InventoryTransactionType.ISSUE,
            quantity: row.quantity,
            referenceType: 'prescription',
            referenceId: prescriptionId,
          },
          dispensedById,
          manager,
        );
        issued.push(txn);
      }
      await manager.save(dispenseItems);

      const refreshed = await manager.find(PrescriptionItem, {
        where: { prescriptionId },
      });
      const allDispensed = refreshed.every(
        (i) => i.status === PrescriptionItemStatus.DISPENSED,
      );
      const anyDispensed = refreshed.some((i) =>
        [
          PrescriptionItemStatus.DISPENSED,
          PrescriptionItemStatus.PARTIAL,
        ].includes(i.status),
      );
      if (allDispensed) prescription.status = PrescriptionStatus.DISPENSED;
      else if (anyDispensed)
        prescription.status = PrescriptionStatus.PARTIALLY_DISPENSED;
      await manager.save(prescription);

      const full = await manager.findOneOrFail(Dispense, {
        where: { id: savedDispense.id },
        relations: { items: true, store: true, dispensedBy: true },
      });

      if (allDispensed) {
        await this.completePharmacyStageIfDone(manager, prescription);
      }

      this.eventEmitter.emit(
        PrescriptionDispensedEvent.name,
        new PrescriptionDispensedEvent(
          prescriptionId,
          prescription.patientId,
          dispensedById,
        ),
      );
      return full;
    });

    for (const txn of issued) {
      await this.stockService.notifyIfLow(txn);
    }
    return result;
  }

  async listDispensesFor(prescriptionId: string): Promise<Dispense[]> {
    return this.dispensesRepository.find({
      where: { prescriptionId },
      relations: { items: true, store: true, dispensedBy: true },
      order: { createdAt: 'DESC' },
    });
  }
}
