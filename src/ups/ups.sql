-- Tabla de historial del UPS (ABB DPA UPScale).
-- Ejecutar A MANO en dbSensors: `synchronize` está en false y TypeORM no crea el esquema.
-- Debe coincidir con src/ups/ups.entity.ts.

CREATE SCHEMA IF NOT EXISTS ups;

CREATE TABLE IF NOT EXISTS ups.historic (
  "timestamp"     timestamptz NOT NULL DEFAULT now() PRIMARY KEY,
  load_kva        numeric NOT NULL,
  load_kw         numeric NOT NULL,
  load_l1         numeric NOT NULL,
  load_l2         numeric NOT NULL,
  load_l3         numeric NOT NULL,
  battery_charge  numeric NOT NULL,
  battery_voltage numeric NOT NULL,
  autonomy        numeric NOT NULL,
  temperature     numeric NOT NULL
);
