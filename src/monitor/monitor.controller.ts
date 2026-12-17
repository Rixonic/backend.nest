import { Controller, Get } from '@nestjs/common';
import { TemperatureMonitorService } from '../monitoring/temperature-monitor.service';
import { TransferMonitorService } from '../electrical/transfer-monitor.service';
import { WaterMonitorService } from '../water/water-monitor.service';
import { OxygenMonitorService } from '../oxygen/oxygen-monitor.service';
import { LiquidMonitorService } from '../liquid/liquid-monitor.service';
import { Co2MonitorService } from '../co2-monitor/co2-monitor.service';
import { UpsMonitorService } from '../ups-monitor/ups-monitor.service';
import { FuelMonitorService } from '../fuel/fuel-monitor.service';

/**
 * Expone el estado en vivo actual (en memoria) de todos los dominios en una sola
 * llamada. Pensado para el primer render del front (SSR/Server Components de
 * Next): se hace `fetch` del snapshot para pintar con datos al instante y luego
 * el WebSocket (`AlertGateway`) mantiene la UI actualizada.
 */
@Controller('monitor')
export class MonitorController {
  constructor(
    private readonly temperature: TemperatureMonitorService,
    private readonly transfer: TransferMonitorService,
    private readonly water: WaterMonitorService,
    private readonly oxygen: OxygenMonitorService,
    private readonly liquid: LiquidMonitorService,
    private readonly co2: Co2MonitorService,
    private readonly ups: UpsMonitorService,
    private readonly fuel: FuelMonitorService,
  ) {}

  @Get('snapshot')
  snapshot() {
    return {
      temperature: this.temperature.getSnapshot(),
      transfer: this.transfer.getSnapshot(),
      water: this.water.getSnapshot(),
      oxygen: this.oxygen.getSnapshot(),
      liquid: this.liquid.getSnapshot(),
      co2: this.co2.getSnapshot(),
      ups: this.ups.getSnapshot(),
      fuel: this.fuel.getSnapshot(),
    };
  }
}
