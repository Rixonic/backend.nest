import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import { UpsReading } from '../../ups/ups.entity';

/** Lectura persistida del UPS (columnas numéricas ya como number). */
export interface UpsHistoryRow {
  timestamp: Date;
  load_kva: number;
  load_kw: number;
  load_l1: number;
  load_l2: number;
  load_l3: number;
  battery_charge: number;
  battery_voltage: number;
  autonomy: number;
  temperature: number;
}

/** Datos a persistir en cada intervalo (sin timestamp: lo genera la BD). */
export type UpsReadingInput = Omit<UpsHistoryRow, 'timestamp'>;

@Injectable()
export class UpsReadingsService {
  constructor(
    @InjectRepository(UpsReading, 'sensors')
    private readonly readingsRepository: Repository<UpsReading>,
  ) {}

  /** Persiste una lectura (el monitor llama cada intervalo de persistencia). */
  async createOne(row: UpsReadingInput): Promise<string> {
    const reading = new UpsReading();
    Object.assign(reading, row);
    await this.readingsRepository.save(reading);
    return 'OK';
  }

  /** Últimas 60 lecturas (más antigua primero), para el gráfico. */
  async findLast(): Promise<UpsHistoryRow[]> {
    const readings = await this.readingsRepository.find({
      order: { timestamp: 'DESC' },
      take: 60,
    });
    return readings.map((r) => this.toRow(r)).reverse();
  }

  /** Lecturas en un rango de tiempo (más antigua primero). */
  async findInterval(start: Date, end: Date): Promise<UpsHistoryRow[]> {
    const readings = await this.readingsRepository.find({
      where: { timestamp: Between(start, end) },
      order: { timestamp: 'DESC' },
    });
    return readings.map((r) => this.toRow(r)).reverse();
  }

  /** Postgres devuelve `numeric` como string: se convierte a number. */
  private toRow(r: UpsReading): UpsHistoryRow {
    return {
      timestamp: new Date(r.timestamp),
      load_kva: Number(r.load_kva),
      load_kw: Number(r.load_kw),
      load_l1: Number(r.load_l1),
      load_l2: Number(r.load_l2),
      load_l3: Number(r.load_l3),
      battery_charge: Number(r.battery_charge),
      battery_voltage: Number(r.battery_voltage),
      autonomy: Number(r.autonomy),
      temperature: Number(r.temperature),
    };
  }
}
