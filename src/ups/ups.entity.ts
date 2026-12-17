import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
} from 'typeorm';

/**
 * Lecturas históricas del UPS ABB DPA UPScale (100 kVA, 6 módulos de 20 kVA).
 * Tabla `ups.historic` (crear a mano con src/ups/ups.sql): una fila por
 * persistencia; `timestamp` se genera automáticamente.
 */
@Entity({ name: 'historic', schema: 'ups', database: 'sensors' })
export class UpsReading extends BaseEntity {
  @CreateDateColumn({ type: 'timestamptz' })
  @PrimaryColumn()
  timestamp: Date; // Clave primaria

  @Column('decimal')
  load_kva: number; // Potencia aparente de salida (kVA)

  @Column('decimal')
  load_kw: number; // Potencia activa de salida (kW)

  @Column('decimal')
  load_l1: number; // Carga fase 1 (%)

  @Column('decimal')
  load_l2: number; // Carga fase 2 (%)

  @Column('decimal')
  load_l3: number; // Carga fase 3 (%)

  @Column('decimal')
  battery_charge: number; // Carga de batería (%)

  @Column('decimal')
  battery_voltage: number; // Tensión de batería (V)

  @Column('decimal')
  autonomy: number; // Autonomía estimada (min)

  @Column('decimal')
  temperature: number; // Temperatura (°C)
}
