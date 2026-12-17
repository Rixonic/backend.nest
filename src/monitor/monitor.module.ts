import { Module } from '@nestjs/common';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { ElectricalModule } from '../electrical/electrical.module';
import { WaterMonitorModule } from '../water/water.module';
import { OxygenMonitorModule } from '../oxygen/oxygen.module';
import { LiquidMonitorModule } from '../liquid/liquid.module';
import { Co2MonitorModule } from '../co2-monitor/co2-monitor.module';
import { UpsMonitorModule } from '../ups-monitor/ups-monitor.module';
import { FuelMonitorModule } from '../fuel/fuel-monitor.module';
import { MonitorController } from './monitor.controller';

/**
 * Endpoint REST de snapshot en vivo. Agrega los monitores (temperatura,
 * transferencia, agua, oxígeno, oxígeno líquido, CO2, UPS, combustible) para servir su estado actual
 * en una sola respuesta.
 */
@Module({
  imports: [
    MonitoringModule,
    ElectricalModule,
    WaterMonitorModule,
    OxygenMonitorModule,
    LiquidMonitorModule,
    Co2MonitorModule,
    UpsMonitorModule,
    FuelMonitorModule,
  ],
  controllers: [MonitorController],
})
export class MonitorModule {}
