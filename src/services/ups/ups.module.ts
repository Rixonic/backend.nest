import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UpsReading } from '../../ups/ups.entity';
import { UpsController } from './ups.controller';
import { UpsReadingsService } from './ups.service';

@Module({
  imports: [TypeOrmModule.forFeature([UpsReading], 'sensors')],
  providers: [UpsReadingsService],
  controllers: [UpsController],
  exports: [UpsReadingsService],
})
export class UpsModule {}
