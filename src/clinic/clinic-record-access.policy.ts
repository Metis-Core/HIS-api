import { ForbiddenException } from '@nestjs/common';
import { RoleGroups } from 'common/access/role-groups';
import type { UserRole } from 'common/enums/userRoles.enum';

export interface ClinicRecordEditor {
  id: string;
  role: UserRole;
}

export function assertCanAmendClinicRecord(
  record: { recordedById: string },
  editor: ClinicRecordEditor | null,
): asserts editor is ClinicRecordEditor {
  if (
    editor &&
    (editor.id === record.recordedById ||
      RoleGroups.ADMINS.roles.includes(editor.role))
  ) {
    return;
  }
  throw new ForbiddenException(
    'Only the person who recorded this, or an administrator, can change it',
  );
}
