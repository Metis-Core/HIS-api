import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LabModule } from 'src/lab/lab.module';
import { OrdersModule } from 'src/orders/orders.module';
import { ServicesModule } from 'src/services/services.module';
import { PriceListItem } from './entities/price-list-item.entity';
import { PriceListController } from './price-list.controller';
import { PriceListService } from './price-list.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([PriceListItem]),
    ServicesModule,
    LabModule,
    OrdersModule,
  ],
  controllers: [PriceListController],
  providers: [PriceListService],
})
export class PriceListModule {}
