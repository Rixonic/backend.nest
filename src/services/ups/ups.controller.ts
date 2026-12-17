import { Controller, Get, Query } from '@nestjs/common';
import { UpsHistoryRow, UpsReadingsService } from './ups.service';

@Controller('ups')
export class UpsController {
  constructor(private readonly readingsService: UpsReadingsService) {}

  @Get('/last')
  findLast(): Promise<UpsHistoryRow[]> {
    return this.readingsService.findLast();
  }

  @Get('/interval')
  findInterval(
    @Query('start') start: Date,
    @Query('end') end: Date,
  ): Promise<UpsHistoryRow[]> {
    return this.readingsService.findInterval(start, end);
  }
}
