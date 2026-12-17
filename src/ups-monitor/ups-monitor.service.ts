import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { AppConfig } from '../config/configuration';
import { ModbusService } from '../acquisition/modbus/modbus.service';
import { AlertGateway } from '../notifications/alert.gateway';
import { TelegramService } from '../notifications/telegram.service';
import { UpsReadingsService } from '../services/ups/ups.service';
import {
  DEVICE,
  GLOBAL_COUNT,
  GLOBAL_START,
  MODULES,
  MODULE_COUNT,
  MODULE_KVA,
  MODULE_START,
  MODULE_STEP,
  ModuleFault,
  UpsSummary,
  decodeGlobal,
  decodeModule,
  evaluateModule,
} from './ups-registers';

export type UpsStatus = 'ok' | 'comm-lost' | 'offline' | 'no-data';

export interface UpsModuleSnapshot {
  id: number;
  /** false sólo si la falla está CONFIRMADA (no ante una falla transitoria). */
  ok: boolean;
  /** Fallas de la lectura actual (sin debounce). */
  faults: ModuleFault[];
  load: number[];
  outputCurrent: number[];
  loadKva: number;
  temperature: number;
}

export interface UpsSnapshot {
  status: UpsStatus;
  updatedAt: string | null;
  summary: UpsSummary | null;
  modules: UpsModuleSnapshot[];
}

/** Estado con debounce: `active` cambia sólo tras N evaluaciones válidas seguidas. */
interface Debounced {
  active: boolean;
  onStreak: number;
  offStreak: number;
}

interface ModuleState extends Debounced {
  id: number;
  faults: ModuleFault[];
  last: Omit<UpsModuleSnapshot, 'id' | 'ok' | 'faults'> | null;
}

const newDebounce = (): Debounced => ({
  active: false,
  onStreak: 0,
  offStreak: 0,
});

/**
 * Avanza un estado con debounce con una evaluación válida. Devuelve 'enter' /
 * 'exit' sólo en la evaluación que confirma el cambio (una única vez).
 */
function step(
  state: Debounced,
  condition: boolean,
  cycles: number,
): 'enter' | 'exit' | null {
  if (condition) {
    state.onStreak++;
    state.offStreak = 0;
    if (!state.active && state.onStreak >= cycles) {
      state.active = true;
      return 'enter';
    }
  } else {
    state.offStreak++;
    state.onStreak = 0;
    if (state.active && state.offStreak >= cycles) {
      state.active = false;
      return 'exit';
    }
  }
  return null;
}

/** Evaluaciones válidas consecutivas para confirmar/recuperar un módulo (~30 s a 5 s). */
const MODULE_CYCLES = 6;
/** Ídem para las alarmas globales (bypass, batería baja): ~10 s. */
const ALARM_CYCLES = 2;
/** Ciclos fallidos consecutivos (red/lectura corta) para pasar a `offline`. */
const OFFLINE_CYCLES = 3;

const REASON: Record<ModuleFault, string> = {
  absent: 'fuera de servicio',
  'general-fault': 'falla general',
  fuse: 'fusible',
  fan: 'ventilador',
  charger: 'cargador',
  'no-load': 'sin carga',
};

/**
 * Monitor del UPS ABB DPA UPScale ST (6 módulos de 20 kVA, N+1, 100 kVA útiles;
 * tarjeta Generex CS141BSC por Modbus TCP, FC3). Cada ciclo lee el bloque global
 * y los 6 bloques de módulo en secuencia; si CUALQUIER lectura falla o llega
 * corta se descarta el ciclo entero (jamás se declara nada por un error de red)
 * y tras 3 ciclos fallidos el estado pasa a `offline`. Difunde por WebSocket
 * (evento `ups`) y persiste en `ups.historic` cada `upsPersist` sólo con estado
 * `ok`. Avisa por Telegram al grupo de Ramos (el mismo del tanque de agua), UNA
 * vez por cambio confirmado: falla/recuperación de un módulo (6 evaluaciones
 * válidas seguidas), y entrada/salida de bypass (flag 123) o de batería baja
 * (flag 117) (2 evaluaciones). El corte de energía (en batería) es sólo estado
 * en vivo, no avisa. Con comunicación perdida no se evalúa ni se persiste.
 */
@Injectable()
export class UpsMonitorService implements OnApplicationBootstrap {
  private readonly logger = new Logger(UpsMonitorService.name);
  private status: UpsStatus = 'no-data';
  private updatedAt: string | null = null;
  private summary: UpsSummary | null = null;
  private failedCycles = 0;
  private polling = false;
  private bypass = newDebounce();
  private batteryLow = newDebounce();
  private modules: ModuleState[] = Array.from({ length: MODULES }, (_, i) => ({
    ...newDebounce(),
    id: i + 1,
    faults: [],
    last: null,
  }));

  constructor(
    private readonly config: ConfigService<AppConfig, true>,
    private readonly scheduler: SchedulerRegistry,
    private readonly modbus: ModbusService,
    private readonly gateway: AlertGateway,
    private readonly telegram: TelegramService,
    private readonly readings: UpsReadingsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.get('flags', { infer: true }).acquisitionEnabled) return;

    const intervals = this.config.get('intervals', { infer: true });
    this.addInterval('ups-poll', intervals.upsPoll, () => void this.poll());
    this.addInterval(
      'ups-persist',
      intervals.upsPersist,
      () => void this.persist(),
    );
    this.logger.log('Monitor de UPS iniciado');
  }

  /** Último estado (para el snapshot REST y el WebSocket). */
  getSnapshot(): UpsSnapshot {
    return {
      status: this.status,
      updatedAt: this.updatedAt,
      summary: this.summary,
      modules: this.modules
        .filter((m) => m.last !== null)
        .map((m) => ({
          id: m.id,
          ok: !m.active,
          faults: m.faults,
          ...(m.last as NonNullable<ModuleState['last']>),
        })),
    };
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.cycle();
    } finally {
      this.polling = false;
    }
  }

  private async cycle(): Promise<void> {
    let globalRegs: number[];
    const moduleRegs: number[][] = [];
    try {
      globalRegs = await this.modbus.readHolding(
        DEVICE,
        GLOBAL_START,
        GLOBAL_COUNT,
      );
      if (!globalRegs || globalRegs.length < GLOBAL_COUNT) {
        throw new Error('bloque global incompleto');
      }
      for (let m = 1; m <= MODULES; m++) {
        const regs = await this.modbus.readHolding(
          DEVICE,
          MODULE_START + m * MODULE_STEP,
          MODULE_COUNT,
        );
        if (!regs || regs.length < MODULE_COUNT) {
          throw new Error(`bloque del módulo ${m} incompleto`);
        }
        moduleRegs.push(regs);
      }
    } catch (err) {
      this.failedCycles++;
      if (this.failedCycles >= OFFLINE_CYCLES && this.status !== 'offline') {
        this.logger.warn(
          `UPS: sin lectura tras ${this.failedCycles} ciclos (${(err as Error).message}); estado offline`,
        );
        this.status = 'offline';
        this.gateway.broadcast('ups', this.getSnapshot());
      }
      return;
    }
    this.failedCycles = 0;

    const global = decodeGlobal(globalRegs);
    if (global.commLost) {
      this.setStatus('comm-lost');
      this.gateway.broadcast('ups', this.getSnapshot());
      return;
    }
    this.setStatus('ok');
    const summary = global.summary;
    this.summary = summary;
    this.updatedAt = new Date().toISOString();

    // Primero se actualiza TODO el estado; recién después se envían los avisos.
    const messages: string[] = [];
    const kva = summary.loadKva.toFixed(1);

    const failed: ModuleState[] = [];
    const recovered: ModuleState[] = [];
    moduleRegs.forEach((regs, index) => {
      const state = this.modules[index];
      const mod = decodeModule(regs);
      state.faults = evaluateModule(
        state.id,
        mod,
        global.mask,
        global.currentSum,
      );
      state.last = {
        load: mod.load,
        outputCurrent: mod.outputCurrent,
        loadKva: mod.loadKva,
        temperature: mod.temperature,
      };
      const change = step(state, state.faults.length > 0, MODULE_CYCLES);
      if (change === 'enter') failed.push(state);
      else if (change === 'exit') recovered.push(state);
    });

    const bypass = step(this.bypass, summary.alarms.onBypass, ALARM_CYCLES);
    const low = step(this.batteryLow, summary.alarms.batteryLow, ALARM_CYCLES);

    const operative = this.modules.filter((m) => !m.active).length;
    for (const m of failed) {
      const reason = m.faults.map((f) => REASON[f]).join(', ');
      this.logger.warn(`UPS: falla confirmada en módulo ${m.id} (${reason})`);
      messages.push(
        `UPS: falla en módulo ${m.id} (${reason}).\n` +
          `Quedan ${operative} de ${MODULES} módulos operativos (${operative * MODULE_KVA} kVA).\n` +
          `Carga actual: ${kva} kVA.`,
      );
    }
    for (const m of recovered) {
      this.logger.log(`UPS: módulo ${m.id} recuperado`);
      messages.push(
        `UPS: módulo ${m.id} recuperado.\n${operative} de ${MODULES} módulos operativos.`,
      );
    }
    if (bypass === 'enter') {
      this.logger.warn('UPS: en bypass');
      messages.push(
        `UPS en bypass: la carga está alimentada directo de la red, sin respaldo de batería.\nCarga actual: ${kva} kVA.`,
      );
    } else if (bypass === 'exit') {
      this.logger.log('UPS: salió de bypass');
      messages.push(
        'UPS: salió de bypass, la carga vuelve a estar protegida.',
      );
    }
    if (low === 'enter') {
      this.logger.warn('UPS: batería baja');
      messages.push(
        `UPS: batería baja.\nCarga de batería: ${summary.batteryCharge} %. Autonomía estimada: ${summary.autonomy} min.\nCarga actual: ${kva} kVA.`,
      );
    } else if (low === 'exit') {
      this.logger.log('UPS: batería recuperada');
      messages.push(
        `UPS: batería recuperada (carga ${summary.batteryCharge} %).`,
      );
    }

    this.gateway.broadcast('ups', this.getSnapshot());
    for (const text of messages) this.send(text);
  }

  private setStatus(next: UpsStatus): void {
    if (next !== this.status) {
      this.logger.warn(`UPS: estado ${this.status} -> ${next}`);
      this.status = next;
    }
  }

  /** Telegram al grupo de Ramos (el mismo del tanque de agua); ya respeta ALERTS_ENABLED. */
  private send(text: string): void {
    const chatId = this.config.get('channels', { infer: true }).sites.ramos
      .telegramChatId;
    void this.telegram.sendMessage(chatId, text);
  }

  private async persist(): Promise<void> {
    if (this.status !== 'ok' || !this.summary) return;
    const s = this.summary;
    try {
      await this.readings.createOne({
        load_kva: s.loadKva,
        load_kw: s.loadKw,
        load_l1: s.load[0],
        load_l2: s.load[1],
        load_l3: s.load[2],
        battery_charge: s.batteryCharge,
        battery_voltage: s.batteryVoltage,
        autonomy: s.autonomy,
        temperature: s.temperature,
      });
    } catch (err) {
      this.logger.error(
        `Error al persistir lectura del UPS: ${(err as Error).message}`,
      );
    }
  }

  private addInterval(name: string, ms: number, fn: () => void): void {
    const handle = setInterval(fn, ms);
    this.scheduler.addInterval(name, handle);
  }
}
