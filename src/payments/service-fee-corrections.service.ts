import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Service } from 'src/services/entities/service.entity';
import { VisitCharge } from './entities/visit-charge.entity';
import { ChargeSource, ChargeStatus } from './enums/charge.enum';
import { InvoicesService } from './invoices.service';
import { PaymentsService } from './payments.service';

export interface ServiceFeeCorrection {
  readonly removed: VisitCharge | null;
  readonly keptPaid: VisitCharge | null;
  readonly added: VisitCharge | null;
}

const NO_CORRECTION: ServiceFeeCorrection = {
  removed: null,
  keptPaid: null,
  added: null,
};

@Injectable()
export class ServiceFeeCorrectionsService {
  constructor(
    @InjectRepository(VisitCharge)
    private readonly charges: Repository<VisitCharge>,
    private readonly invoices: InvoicesService,
    private readonly payments: PaymentsService,
  ) {}

  async replaceServiceFee(
    visitId: string,
    fromCode: string | null,
    toCode: string | null,
    addedById: string,
  ): Promise<ServiceFeeCorrection> {
    if (fromCode === toCode) return NO_CORRECTION;
    const dropped = fromCode
      ? await this.dropOnePending(visitId, fromCode)
      : NO_CORRECTION;
    const added = toCode
      ? await this.payments.addServiceFee(visitId, toCode, addedById)
      : null;
    return { ...dropped, added };
  }

  private async dropOnePending(
    visitId: string,
    code: string,
  ): Promise<ServiceFeeCorrection> {
    const billed = await this.charges
      .createQueryBuilder('charge')
      .innerJoin(
        Service,
        'service',
        'service.id = charge.referenceId AND service.code = :code',
        { code },
      )
      .where('charge.visitId = :visitId', { visitId })
      .andWhere('charge.source = :source', { source: ChargeSource.SERVICE })
      .orderBy('charge.createdAt', 'DESC')
      .getMany();
    const pending = billed.find((c) => c.status === ChargeStatus.PENDING);
    if (!pending) {
      const paid = billed.find((c) => c.status === ChargeStatus.PAID) ?? null;
      return { ...NO_CORRECTION, keptPaid: paid };
    }
    await this.charges.remove(pending);
    await this.invoices.syncForVisit(visitId);
    return { ...NO_CORRECTION, removed: pending };
  }
}
