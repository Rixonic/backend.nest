import { UpsMonitorService } from './ups-monitor.service';

const CHAT = -4086643597;

/** Bloque global real (100..183) con overrides por offset. */
const globalRegs = (o: Record<number, number> = {}): number[] => {
  const r = [
    33, 21, 18, 100, 226, 225, 225, 30, 129, 4, 327, 49, 49, 49, 0,
    ...new Array(24).fill(0),
    1, 219, 219, 219, 608, 392, 335, 4539, 66, 32896, 0, 32896, 128,
    ...new Array(8).fill(0),
    11, 9, 7, 0, 0, 0, 0, 0, 499, 63,
    ...new Array(7).fill(0),
    49, 227, 226, 226, 0, 0, 17493,
  ];
  for (const [k, v] of Object.entries(o)) r[Number(k)] = v;
  return r;
};

/** Bloque de módulo (67 regs) con overrides por offset. */
const moduleRegs = (o: Record<number, number> = {}): number[] => {
  const r = [
    34, 20, 18, 100, 226, 225, 225, 30, 125, 4, 326, 49, 49, 49, 0,
    ...new Array(24).fill(0),
    1, 219, 219, 219, 104, 63, 56, 37307, 0, 32896, 0, 32896, 128,
    ...new Array(8).fill(0),
    11, 9, 7, 0, 0, 0, 0,
  ];
  for (const [k, v] of Object.entries(o)) r[Number(k)] = v;
  return r;
};

/** Módulo 3 sin carga (corrientes en 0). */
const NO_LOAD = { 43: 0, 44: 0, 45: 0 };

interface Scenario {
  global: number[];
  modules: Record<number, number[]>;
  fail?: boolean;
}

function build() {
  const flags = { acquisitionEnabled: true, alertsEnabled: true };
  const config = {
    get: (k: string) =>
      k === 'flags'
        ? flags
        : k === 'channels'
          ? { sites: { ramos: { telegramChatId: CHAT } } }
          : {},
  };
  const sc: Scenario = { global: globalRegs(), modules: {} };
  const modbus = {
    readHolding: jest.fn((_d: string, addr: number) => {
      if (sc.fail) return Promise.reject(new Error('timeout'));
      if (addr === 100) return Promise.resolve(sc.global);
      const m = (addr - 30000) / 100;
      return Promise.resolve(sc.modules[m] ?? moduleRegs());
    }),
  };
  const gateway = { broadcast: jest.fn() };
  const telegram = { sendMessage: jest.fn() };
  const readings = { createOne: jest.fn().mockResolvedValue('OK') };
  const svc = new UpsMonitorService(
    config as never,
    {} as never,
    modbus as never,
    gateway as never,
    telegram as never,
    readings as never,
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const priv = svc as any;
  const poll = async (n = 1) => {
    for (let i = 0; i < n; i++) await priv.poll();
  };
  return { svc, priv, sc, modbus, gateway, telegram, readings, poll };
}

describe('UpsMonitorService', () => {
  it('decodifica la muestra real', async () => {
    const { svc, poll, modbus, gateway } = build();
    await poll();
    expect(modbus.readHolding).toHaveBeenCalledWith('ups', 100, 84);
    expect(modbus.readHolding).toHaveBeenCalledWith('ups', 30100, 67);
    expect(modbus.readHolding).toHaveBeenCalledWith('ups', 30600, 67);
    const snap = svc.getSnapshot();
    expect(snap.status).toBe('ok');
    expect(snap.updatedAt).not.toBeNull();
    expect(snap.summary).toMatchObject({
      load: [33, 21, 18],
      loadKva: 29.2,
      loadKw: 27,
      batteryCharge: 100,
      batteryVoltage: 327,
      batteryCondition: 0,
      autonomy: 129,
      temperature: 30,
      inputVoltage: [226, 225, 225],
      outputVoltage: [219, 219, 219],
      outputCurrent: [60.8, 39.2, 33.5],
      outputFrequency: 49.9,
    });
    expect(snap.summary?.alarms.onBypass).toBe(false);
    expect(snap.modules).toHaveLength(6);
    expect(snap.modules.every((m) => m.ok && m.faults.length === 0)).toBe(true);
    expect(gateway.broadcast).toHaveBeenCalledWith('ups', snap);
  });

  it('operación normal no envía nada', async () => {
    const { poll, telegram } = build();
    await poll(20);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('falla sin carga: alerta una sola vez, recién en el 6to ciclo', async () => {
    const { svc, sc, poll, telegram } = build();
    sc.modules[3] = moduleRegs(NO_LOAD);
    await poll(5);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(svc.getSnapshot().modules[2]).toMatchObject({
      ok: true,
      faults: ['no-load'],
    });
    await poll();
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      CHAT,
      'UPS: falla en módulo 3 (sin carga).\nQuedan 5 de 6 módulos operativos (100 kVA).\nCarga actual: 29.2 kVA.',
    );
    expect(svc.getSnapshot().modules[2].ok).toBe(false);
    await poll(10);
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('una falla transitoria de 5 ciclos no alerta', async () => {
    const { sc, poll, telegram } = build();
    sc.modules[3] = moduleRegs(NO_LOAD);
    await poll(5);
    delete sc.modules[3];
    await poll(10);
    sc.modules[3] = moduleRegs(NO_LOAD);
    await poll(5);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('mensaje de recuperación tras 6 ciclos sanos', async () => {
    const { svc, sc, poll, telegram } = build();
    sc.modules[3] = moduleRegs(NO_LOAD);
    await poll(6);
    telegram.sendMessage.mockClear();
    delete sc.modules[3];
    await poll(5);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    await poll();
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      CHAT,
      'UPS: módulo 3 recuperado.\n6 de 6 módulos operativos.',
    );
    expect(svc.getSnapshot().modules[2].ok).toBe(true);
  });

  it('bit de la máscara apagado = módulo fuera de servicio', async () => {
    const { sc, poll, telegram } = build();
    sc.global = globalRegs({ 69: 63 & ~(1 << 2) });
    await poll(6);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      CHAT,
      'UPS: falla en módulo 3 (fuera de servicio).\nQuedan 5 de 6 módulos operativos (100 kVA).\nCarga actual: 29.2 kVA.',
    );
  });

  it('flags del módulo se listan con sus motivos', async () => {
    const { sc, poll, telegram } = build();
    sc.modules[2] = moduleRegs({ 30: 1, 31: 1 });
    await poll(6);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      CHAT,
      expect.stringContaining('módulo 2 (fusible, ventilador)'),
    );
  });

  it('error de red nunca alerta, no avanza contadores y pasa a offline tras 3', async () => {
    const { svc, sc, poll, telegram } = build();
    sc.modules[3] = moduleRegs(NO_LOAD);
    await poll(5);
    sc.fail = true;
    await poll(2);
    expect(svc.getSnapshot().status).toBe('ok');
    await poll();
    expect(svc.getSnapshot().status).toBe('offline');
    expect(svc.getSnapshot().summary).not.toBeNull(); // conserva últimos valores
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    sc.fail = false;
    await poll(); // 6ta evaluación válida: los contadores se conservaron
    expect(svc.getSnapshot().status).toBe('ok');
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('lectura corta descarta el ciclo', async () => {
    const { sc, poll, telegram, svc } = build();
    sc.modules[3] = moduleRegs(NO_LOAD).slice(0, 10);
    await poll(10);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(svc.getSnapshot().status).toBe('offline');
  });

  it('comunicación perdida (bloques en cero) no alerta ni persiste', async () => {
    const { svc, sc, poll, telegram, readings, priv } = build();
    sc.global = new Array(84).fill(0);
    for (let m = 1; m <= 6; m++) sc.modules[m] = new Array(67).fill(0);
    await poll(10);
    expect(svc.getSnapshot().status).toBe('comm-lost');
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    await priv.persist();
    expect(readings.createOne).not.toHaveBeenCalled();
  });

  it('flag 34 = comunicación perdida', async () => {
    const { svc, sc, poll } = build();
    sc.global = globalRegs({ 34: 1 });
    await poll();
    expect(svc.getSnapshot().status).toBe('comm-lost');
  });

  it('dos módulos en el mismo ciclo: un mensaje por módulo', async () => {
    const { sc, poll, telegram } = build();
    sc.modules[3] = moduleRegs(NO_LOAD);
    sc.modules[5] = moduleRegs({ 32: 1 });
    await poll(6);
    expect(telegram.sendMessage).toHaveBeenCalledTimes(2);
    const texts = telegram.sendMessage.mock.calls.map((c) => c[1] as string);
    expect(texts[0]).toContain('módulo 3 (sin carga)');
    expect(texts[1]).toContain('módulo 5 (falla general)');
    expect(texts[0]).toContain('Quedan 4 de 6 módulos operativos (80 kVA)');
  });

  it('persiste sólo con estado ok', async () => {
    const { priv, poll, readings, sc } = build();
    await priv.persist();
    expect(readings.createOne).not.toHaveBeenCalled(); // no-data
    await poll();
    await priv.persist();
    expect(readings.createOne).toHaveBeenCalledWith({
      load_kva: 29.2,
      load_kw: 27,
      load_l1: 33,
      load_l2: 21,
      load_l3: 18,
      battery_charge: 100,
      battery_voltage: 327,
      autonomy: 129,
      temperature: 30,
    });
    sc.fail = true;
    await poll(3);
    readings.createOne.mockClear();
    await priv.persist();
    expect(readings.createOne).not.toHaveBeenCalled(); // offline
  });

  it('un error al persistir se captura', async () => {
    const { priv, poll, readings } = build();
    readings.createOne.mockRejectedValue(new Error('db'));
    await poll();
    await expect(priv.persist()).resolves.toBeUndefined();
  });

  it('no se solapan ciclos', async () => {
    const { priv, modbus } = build();
    let release!: (v: number[]) => void;
    modbus.readHolding.mockImplementationOnce(
      () => new Promise<number[]>((r) => (release = r)),
    );
    const first = priv.poll();
    await priv.poll(); // se salta
    expect(modbus.readHolding).toHaveBeenCalledTimes(1);
    release(globalRegs());
    await first;
    expect(modbus.readHolding).toHaveBeenCalledTimes(7);
  });

  describe('bypass', () => {
    const BYPASS_MSG =
      'UPS en bypass: la carga está alimentada directo de la red, sin respaldo de batería.\nCarga actual: 29.2 kVA.';

    it('alerta una vez en el 2do ciclo', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 23: 1 });
      await poll();
      expect(telegram.sendMessage).not.toHaveBeenCalled();
      await poll();
      expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(telegram.sendMessage).toHaveBeenCalledWith(CHAT, BYPASS_MSG);
      await poll(5);
      expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('un ciclo suelto no alerta', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 23: 1 });
      await poll();
      sc.global = globalRegs();
      await poll(5);
      sc.global = globalRegs({ 23: 1 });
      await poll();
      expect(telegram.sendMessage).not.toHaveBeenCalled();
    });

    it('avisa la salida tras 2 ciclos', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 23: 1 });
      await poll(2);
      telegram.sendMessage.mockClear();
      sc.global = globalRegs();
      await poll();
      expect(telegram.sendMessage).not.toHaveBeenCalled();
      await poll();
      expect(telegram.sendMessage).toHaveBeenCalledWith(
        CHAT,
        'UPS: salió de bypass, la carga vuelve a estar protegida.',
      );
    });

    it('error de red y comunicación perdida no cuentan ni alertan', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 23: 1 });
      await poll();
      sc.fail = true;
      await poll(3);
      sc.fail = false;
      sc.global = new Array(84).fill(0);
      await poll(3);
      expect(telegram.sendMessage).not.toHaveBeenCalled();
      sc.global = globalRegs({ 23: 1 });
      await poll();
      expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('bypass y falla de módulo en el mismo ciclo envían ambos', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 23: 1 });
      sc.modules[3] = moduleRegs(NO_LOAD);
      await poll(6);
      expect(telegram.sendMessage).toHaveBeenCalledTimes(2);
    });
  });

  describe('batería baja y en batería', () => {
    it('en batería (16) sin batería baja no envía nada', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 16: 1 });
      await poll(10);
      expect(telegram.sendMessage).not.toHaveBeenCalled();
    });

    it('batería baja alerta una vez en el 2do ciclo', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 16: 1, 17: 1, 3: 18, 8: 6 });
      await poll();
      expect(telegram.sendMessage).not.toHaveBeenCalled();
      await poll(5);
      expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(telegram.sendMessage).toHaveBeenCalledWith(
        CHAT,
        'UPS: batería baja.\nCarga de batería: 18 %. Autonomía estimada: 6 min.\nCarga actual: 29.2 kVA.',
      );
    });

    it('un ciclo suelto no alerta y la salida avisa', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 17: 1 });
      await poll();
      sc.global = globalRegs();
      await poll(3);
      expect(telegram.sendMessage).not.toHaveBeenCalled();
      sc.global = globalRegs({ 17: 1 });
      await poll(2);
      telegram.sendMessage.mockClear();
      sc.global = globalRegs({ 3: 85 });
      await poll(2);
      expect(telegram.sendMessage).toHaveBeenCalledWith(
        CHAT,
        'UPS: batería recuperada (carga 85 %).',
      );
    });

    it('error de red y comunicación perdida no alertan', async () => {
      const { sc, poll, telegram } = build();
      sc.global = globalRegs({ 17: 1 });
      await poll();
      sc.fail = true;
      await poll(3);
      expect(telegram.sendMessage).not.toHaveBeenCalled();
    });
  });
});
