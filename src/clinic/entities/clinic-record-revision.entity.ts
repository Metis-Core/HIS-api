import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from 'common/entities/base.entity';
import { User } from 'src/users/entities/user.entity';
import type {
  LabResultData,
  LabResultFlags,
} from 'src/lab/results/result-schema.types';
import { ClinicRecord } from './clinic-record.entity';

@Entity('clinic_record_revisions')
export class ClinicRecordRevision extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  recordId: string;

  @ManyToOne(() => ClinicRecord, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'recordId' })
  record: ClinicRecord;

  @Column({ type: 'jsonb' })
  data: LabResultData;

  @Column({ type: 'jsonb', nullable: true })
  flags: LabResultFlags | null;

  @Column({ type: 'varchar', length: 255 })
  reason: string;

  @Column({ type: 'uuid' })
  editedById: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'editedById' })
  editedBy: User;
}
