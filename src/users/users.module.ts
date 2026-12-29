import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PasswordPolicyService } from 'common/security/password-policy.service';
import { PasswordService } from 'common/services/password.service';
import { User } from './entities/user.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [TypeOrmModule.forFeature([User])],
  controllers: [UsersController],
  providers: [UsersService, PasswordService, PasswordPolicyService],
  exports: [UsersService, PasswordService, PasswordPolicyService],
})
export class UsersModule {}
