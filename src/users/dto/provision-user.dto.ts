import { OmitType } from '@nestjs/mapped-types';
import { IsProvisioningPassword } from 'common/decorators/password.decorator';
import { CreateUserDto } from './create-user.dto';

export class ProvisionUserDto extends OmitType(CreateUserDto, [
  'password',
] as const) {
  @IsProvisioningPassword()
  password: string;
}
