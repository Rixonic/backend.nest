/**
 * Mapa de registros del UPS ABB DPA UPScale ST (tarjeta Generex CS141BSC,
 * Modbus TCP, FC3). Sólo funciones puras de decodificación: sin I/O.
 *
 * Bloque global: `readHolding('ups', 100, 84)`. Bloque del módulo m (1..6):
 * `readHolding('ups', 30000 + m*100, 67)`, con los mismos offsets. Todos los
 * offsets son relativos al inicio del bloque.
 */

export const DEVICE = 'ups';
export const GLOBAL_START = 100;
export const GLOBAL_COUNT = 84;
export const MODULE_START = 30000;
export const MODULE_STEP = 100;
export const MODULE_COUNT = 67;
/** Módulos instalados (uno es redundante, N+1). */
export const MODULES = 6;
/** Potencia nominal de cada módulo (kVA). */
export const MODULE_KVA = 20;

/** Offsets dentro de cada bloque. */
export const OFF = {
  /** Carga % por fase (L1..L3). */
  load: 0,
  batteryCharge: 3,
  /** Tensión de entrada (V) por fase. */
  inputVoltage: 4,
  /** Temperatura (°C, con signo). */
  temperature: 7,
  /** Autonomía (min, con signo). */
  autonomy: 8,
  /** Estado: 4 = normal; 0 = ausente. */
  status: 9,
  batteryVoltage: 10,
  /** Flags de alarma (registros 115..138), 0/1. */
  flagOnBattery: 16,
  flagBatteryLow: 17,
  flagOverTemperature: 19,
  flagOverload: 22,
  flagOnBypass: 23,
  flagChargerFailed: 27,
  flagFanFailure: 30,
  flagFuseFailure: 31,
  flagGeneralFault: 32,
  /** Comunicación perdida entre la tarjeta y el UPS. */
  flagCommLost: 34,
  /** Tensión de salida (V) por fase. */
  outputVoltage: 40,
  /** Corriente de salida (A x10) por fase. */
  outputCurrent: 43,
  /** kW por fase (SÓLO bloque global; en los módulos repite el global). */
  kw: 60,
  /** Frecuencia de salida (Hz x10), sólo global. */
  outputFrequency: 68,
  /** Máscara de módulos presentes, sólo global (bit m-1 = módulo m). */
  moduleMask: 69,
  /** Estado de la batería, sólo global: 0 buena, 1 débil, 2 reemplazar. */
  batteryCondition: 82,
} as const;

// Nota: el offset 39 (bypass manual) es poco confiable y se ignora a propósito.

export type ModuleFault =
  | 'absent'
  | 'general-fault'
  | 'fuse'
  | 'fan'
  | 'charger'
  | 'no-load';

export interface UpsAlarms {
  onBattery: boolean;
  batteryLow: boolean;
  overTemperature: boolean;
  overload: boolean;
  onBypass: boolean;
  chargerFailed: boolean;
  fanFailure: boolean;
  fuseFailure: boolean;
  generalFault: boolean;
}

export interface UpsSummary {
  load: number[];
  loadKva: number;
  loadKw: number;
  batteryCharge: number;
  batteryVoltage: number;
  batteryCondition: number;
  autonomy: number;
  temperature: number;
  inputVoltage: number[];
  outputVoltage: number[];
  /** Corriente de salida por fase en amperes. */
  outputCurrent: number[];
  outputFrequency: number;
  alarms: UpsAlarms;
}

export interface GlobalDecoded {
  /** La tarjeta perdió la comunicación con el UPS (flag 34 o estado global 0). */
  commLost: boolean;
  summary: UpsSummary;
  /** Máscara de módulos presentes (0 = el equipo no la informa). */
  mask: number;
  /** Suma de corrientes de salida (A). */
  currentSum: number;
}

export interface ModuleDecoded {
  status: number;
  load: number[];
  /** Corriente de salida por fase en amperes. */
  outputCurrent: number[];
  loadKva: number;
  temperature: number;
  flags: { generalFault: boolean; fuse: boolean; fan: boolean; charger: boolean };
}

/** Registro de 16 bits sin signo -> con signo. */
export const signed16 = (v: number): number => (v > 0x7fff ? v - 0x10000 : v);

const triple = (regs: number[], off: number): number[] => [
  regs[off],
  regs[off + 1],
  regs[off + 2],
];

const round1 = (v: number): number => Math.round(v * 10) / 10;

/** kVA = sum(V * I) / 1000, con la corriente en A (registro / 10). */
const kva = (voltage: number[], currentA: number[]): number =>
  round1(voltage.reduce((acc, v, i) => acc + (v * currentA[i]) / 1000, 0));

const currentsA = (regs: number[]): number[] =>
  triple(regs, OFF.outputCurrent).map((c) => c / 10);

export function decodeGlobal(regs: number[]): GlobalDecoded {
  const outputVoltage = triple(regs, OFF.outputVoltage);
  const outputCurrent = currentsA(regs);
  const flag = (off: number): boolean => regs[off] === 1;
  return {
    commLost: flag(OFF.flagCommLost) || regs[OFF.status] === 0,
    mask: regs[OFF.moduleMask],
    currentSum: outputCurrent.reduce((a, b) => a + b, 0),
    summary: {
      load: triple(regs, OFF.load),
      loadKva: kva(outputVoltage, outputCurrent),
      loadKw: triple(regs, OFF.kw).reduce((a, b) => a + b, 0),
      batteryCharge: regs[OFF.batteryCharge],
      batteryVoltage: regs[OFF.batteryVoltage],
      batteryCondition: regs[OFF.batteryCondition],
      autonomy: signed16(regs[OFF.autonomy]),
      temperature: signed16(regs[OFF.temperature]),
      inputVoltage: triple(regs, OFF.inputVoltage),
      outputVoltage,
      outputCurrent,
      outputFrequency: regs[OFF.outputFrequency] / 10,
      alarms: {
        onBattery: flag(OFF.flagOnBattery),
        batteryLow: flag(OFF.flagBatteryLow),
        overTemperature: flag(OFF.flagOverTemperature),
        overload: flag(OFF.flagOverload),
        onBypass: flag(OFF.flagOnBypass),
        chargerFailed: flag(OFF.flagChargerFailed),
        fanFailure: flag(OFF.flagFanFailure),
        fuseFailure: flag(OFF.flagFuseFailure),
        generalFault: flag(OFF.flagGeneralFault),
      },
    },
  };
}

export function decodeModule(regs: number[]): ModuleDecoded {
  const outputCurrent = currentsA(regs);
  const flag = (off: number): boolean => regs[off] === 1;
  return {
    status: regs[OFF.status],
    load: triple(regs, OFF.load),
    outputCurrent,
    loadKva: kva(triple(regs, OFF.outputVoltage), outputCurrent),
    temperature: signed16(regs[OFF.temperature]),
    flags: {
      generalFault: flag(OFF.flagGeneralFault),
      fuse: flag(OFF.flagFuseFailure),
      fan: flag(OFF.flagFanFailure),
      charger: flag(OFF.flagChargerFailed),
    },
  };
}

/**
 * Fallas actuales del módulo `id` (1..6). `absent` si su estado es 0 o si la
 * máscara global (cuando no es 0) no tiene su bit; en ese caso no se evalúa
 * nada más. `no-load`: sus tres corrientes suman 0 mientras el UPS entrega
 * >= 10 A en total (un módulo sano reparte la carga).
 */
export function evaluateModule(
  id: number,
  mod: ModuleDecoded,
  mask: number,
  globalCurrentSum: number,
): ModuleFault[] {
  const bitClear = mask !== 0 && ((mask >> (id - 1)) & 1) === 0;
  if (mod.status === 0 || bitClear) return ['absent'];

  const faults: ModuleFault[] = [];
  if (mod.flags.generalFault) faults.push('general-fault');
  if (mod.flags.fuse) faults.push('fuse');
  if (mod.flags.fan) faults.push('fan');
  if (mod.flags.charger) faults.push('charger');
  const moduleCurrent = mod.outputCurrent.reduce((a, b) => a + b, 0);
  if (moduleCurrent === 0 && globalCurrentSum >= 10) faults.push('no-load');
  return faults;
}
