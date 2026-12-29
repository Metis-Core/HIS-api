import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RequestContext } from 'core/request-context/request-context';
import { BaseCrudService } from 'common/services/crud.service';
import { priceFloor } from 'common/utils/minimum-price';
import { ServicesService } from 'src/services/services.service';
import type { DispensedLine } from 'src/pharmacy/events/dispensed-line';
import { InvoicesService } from './invoices.service';
import { AdjustChargePriceDto } from './dto/adjust-charge-price.dto';
import { CreateVisitChargeDto } from './dto/create-visit-charge.dto';
import { VisitCharge } from './entities/visit-charge.entity';
import { ChargeSource, ChargeStatus } from './enums/charge.enum';

const formatUgx = (value: number) => value.toLocaleString('en-US');

const FREELY_PRICED = 0;

export interface VisitBill {
  readonly items: VisitCharge[];
  readonly total: number;
  readonly outstanding: number;
}

@Injectable()
export class PaymentsService extends BaseCrudService<VisitCharge> {
  constructor(
    @InjectRepository(VisitCharge)
    private readonly charges: Repository<VisitCharge>,
    private readonly servicesService: ServicesService,
    private readonly invoices: InvoicesService,
  ) {
    super(charges);
  }

  async billForVisit(visitId: string): Promise<VisitBill> {
    const items = await this.charges.find({
      where: { visitId },
      order: { createdAt: 'ASC' },
    });
    const billable = items.filter((c) => c.status !== ChargeStatus.WAIVED);
    return {
      items,
      total: billable.reduce((sum, c) => sum + c.amount, 0),
      outstanding: billable
        .filter((c) => c.status === ChargeStatus.PENDING)
        .reduce((sum, c) => sum + c.amount, 0),
    };
  }

  async addCharge(
    dto: CreateVisitChargeDto,
    addedById: string | null,
  ): Promise<VisitCharge> {
    const quantity = dto.quantity ?? 1;
    if (dto.serviceId) {
      const service = await this.servicesService.findOne(dto.serviceId);
      return this.record({
        visitId: dto.visitId,
        source: ChargeSource.SERVICE,
        referenceId: service.id,
        description: service.name,
        unitPrice: service.fee,
        minUnitPrice: service.minFee,
        quantity,
        addedById,
      });
    }
    return this.record({
      visitId: dto.visitId,
      source: ChargeSource.OTHER,
      referenceId: null,
      description: dto.description!.trim(),
      unitPrice: dto.unitPrice!,
      minUnitPrice: FREELY_PRICED,
      quantity,
      addedById,
    });
  }

  async addConsultationFee(
    visitId: string,
    addedById: string,
  ): Promise<VisitCharge | null> {
    const existing = await this.charges.findOne({
      where: { visitId, source: ChargeSource.CONSULTATION },
    });
    if (existing) return existing;
    const service = await this.servicesService.findConsultationService();
    if (!service) return null;
    return this.record({
      visitId,
      source: ChargeSource.CONSULTATION,
      referenceId: service.id,
      description: service.name,
      unitPrice: service.fee,
      minUnitPrice: service.minFee,
      quantity: 1,
      addedById,
    });
  }

  /** Bills a priced service looked up by its code; a fee of 0 is recorded as a free line. */
  async addServiceFee(
    visitId: string,
    code: string,
    addedById: string,
  ): Promise<VisitCharge | null> {
    const service = await this.servicesService.findActiveByCode(code);
    if (!service) return null;
    return this.record({
      visitId,
      source: ChargeSource.SERVICE,
      referenceId: service.id,
      description: service.name,
      unitPrice: service.fee,
      minUnitPrice: service.minFee,
      quantity: 1,
      addedById,
    });
  }

  async addPrescriptionCharges(
    visitId: string,
    prescriptionId: string,
    lines: readonly {
      prescriptionItemId: string;
      name: string;
      quantity: number;
      unitPrice: number;
    }[],
    addedById: string,
  ): Promise<VisitCharge[]> {
    const priced = lines.filter((line) => line.unitPrice > 0);
    if (priced.length === 0) return [];
    const saved = await this.charges.save(
      priced.map((line) =>
        this.charges.create({
          visitId,
          source: ChargeSource.PHARMACY,
          referenceId: prescriptionId,
          referenceItemId: line.prescriptionItemId,
          description: line.name,
          unitPrice: line.unitPrice,
          listUnitPrice: line.unitPrice,
          minUnitPrice: FREELY_PRICED,
          quantity: line.quantity,
          amount: line.unitPrice * line.quantity,
          addedById,
        }),
      ),
    );
    await this.invoices.syncForVisit(visitId);
    return saved;
  }

  async reducePrescriptionChargesToDispensed(
    prescriptionId: string,
    lines: readonly DispensedLine[],
  ): Promise<void> {
    const pending = await this.charges.find({
      where: {
        referenceId: prescriptionId,
        source: ChargeSource.PHARMACY,
        status: ChargeStatus.PENDING,
      },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    if (pending.length === 0) return;
    const { visitId } = pending[0];
    const dispensed = this.dispensedPerCharge(pending, lines);
    const { total, paid } = await this.invoices.forVisit(visitId);
    let reducible = Math.max(total - paid, 0);
    const reduced: VisitCharge[] = [];
    const emptied: VisitCharge[] = [];
    for (const charge of pending) {
      const given = dispensed.get(charge.id);
      if (given === undefined || given >= charge.quantity) continue;
      const removable =
        charge.unitPrice > 0
          ? Math.floor(reducible / charge.unitPrice)
          : charge.quantity;
      const quantity = Math.max(given, charge.quantity - removable);
      if (quantity === charge.quantity) continue;
      reducible -= charge.unitPrice * (charge.quantity - quantity);
      charge.quantity = quantity;
      charge.amount = charge.unitPrice * quantity;
      (quantity === 0 ? emptied : reduced).push(charge);
    }
    if (reduced.length === 0 && emptied.length === 0) return;
    if (reduced.length > 0) await this.charges.save(reduced);
    if (emptied.length > 0) await this.charges.remove(emptied);
    await this.invoices.syncForVisit(visitId);
  }

  private dispensedPerCharge(
    charges: readonly VisitCharge[],
    lines: readonly DispensedLine[],
  ): Map<string, number> {
    const byItem = new Map(
      lines.map((line) => [line.prescriptionItemId, line.dispensedQuantity]),
    );
    const unlinked = [...lines];
    const dispensed = new Map<string, number>();
    for (const charge of charges) {
      if (charge.referenceItemId) {
        const given = byItem.get(charge.referenceItemId);
        if (given !== undefined) dispensed.set(charge.id, given);
        continue;
      }
      const match = unlinked.findIndex(
        (line) => line.name === charge.description,
      );
      if (match === -1) continue;
      dispensed.set(charge.id, unlinked[match].dispensedQuantity);
      unlinked.splice(match, 1);
    }
    return dispensed;
  }

  async addLabCharges(
    visitId: string,
    items: readonly {
      itemId: string;
      testName: string;
      price: number;
      minPrice: number | null;
    }[],
    addedById: string,
  ): Promise<VisitCharge[]> {
    const rows = items.map((item) =>
      this.charges.create({
        visitId,
        source: ChargeSource.LAB,
        referenceId: item.itemId,
        description: item.testName,
        unitPrice: item.price,
        listUnitPrice: item.price,
        minUnitPrice: item.minPrice,
        quantity: 1,
        amount: item.price,
        addedById,
      }),
    );
    const saved = await this.charges.save(rows);
    await this.invoices.syncForVisit(visitId);
    return saved;
  }

  async addProcedureCharge(
    visitId: string,
    source: ChargeSource.RADIOLOGY | ChargeSource.SURGERY,
    order: { id: string; name: string; price: number; minPrice: number | null },
    addedById: string,
  ): Promise<VisitCharge> {
    return this.record({
      visitId,
      source,
      referenceId: order.id,
      description: order.name,
      unitPrice: order.price,
      minUnitPrice: order.minPrice,
      quantity: 1,
      addedById,
    });
  }

  async adjustPrice(
    id: string,
    dto: AdjustChargePriceDto,
  ): Promise<VisitCharge> {
    const charge = await this.findOne(id);
    if (charge.status !== ChargeStatus.PENDING) {
      throw new BadRequestException('Only pending charges can be re-priced');
    }
    const floor = priceFloor(charge.listUnitPrice, charge.minUnitPrice);
    if (dto.unitPrice < floor) {
      throw new BadRequestException(
        floor === charge.listUnitPrice
          ? `${charge.description} has no approved discount and cannot go below UGX ${formatUgx(floor)}`
          : `${charge.description} cannot go below the minimum of UGX ${formatUgx(floor)}`,
      );
    }
    const amount = dto.unitPrice * charge.quantity;
    const { total, paid } = await this.invoices.forVisit(charge.visitId);
    if (total - charge.amount + amount < paid) {
      throw new BadRequestException(
        `UGX ${formatUgx(paid)} is already paid on this invoice; void a payment before lowering the bill below it`,
      );
    }
    charge.unitPrice = dto.unitPrice;
    charge.amount = amount;
    charge.priceAdjustmentReason = dto.reason;
    charge.priceAdjustedById = RequestContext.getCurrentUserId() ?? null;
    charge.priceAdjustedAt = new Date();
    const saved = await this.charges.save(charge);
    await this.invoices.syncForVisit(charge.visitId);
    return saved;
  }

  async dropPendingChargesFor(referenceId: string): Promise<void> {
    const pending = await this.charges.find({
      where: { referenceId, status: ChargeStatus.PENDING },
    });
    if (pending.length === 0) return;
    await this.charges.remove(pending);
    await this.invoices.syncForVisit(pending[0].visitId);
  }

  async setStatus(id: string, status: ChargeStatus): Promise<VisitCharge> {
    const charge = await this.findOne(id);
    charge.status = status;
    const saved = await this.charges.save(charge);
    await this.invoices.syncForVisit(charge.visitId);
    return saved;
  }

  override async remove(id: string): Promise<void> {
    const charge = await this.findOne(id);
    if (charge.status !== ChargeStatus.PENDING) {
      throw new BadRequestException('Only pending charges can be removed');
    }
    await super.remove(id);
    await this.invoices.syncForVisit(charge.visitId);
  }

  private async record(
    charge: Pick<
      VisitCharge,
      | 'visitId'
      | 'source'
      | 'referenceId'
      | 'description'
      | 'unitPrice'
      | 'minUnitPrice'
      | 'quantity'
      | 'addedById'
    >,
  ): Promise<VisitCharge> {
    const saved = await this.charges.save(
      this.charges.create({
        ...charge,
        listUnitPrice: charge.unitPrice,
        amount: charge.unitPrice * charge.quantity,
      }),
    );
    await this.invoices.syncForVisit(charge.visitId);
    return saved;
  }
}
