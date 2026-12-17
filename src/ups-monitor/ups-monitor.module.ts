import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { UpsModule } from '../services/ups/ups.module';
import { UpsMonitorService } from './ups-monitor.service';

/**
 * Monitoreo del UPS ABB DPA UPScale. Importa la capa de persistencia (lecturas)
 * y las notificaciones (gateway WebSocket + Telegram); la adquisición Modbus es
 * global.
 */
@Module({
  imports: [UpsModule, NotificationsModule],
  providers: [UpsMonitorService],
  exports: [UpsMonitorService],
})
export class UpsMonitorModule {}
