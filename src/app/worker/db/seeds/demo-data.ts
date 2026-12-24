import type { SqlDb } from '../sql-db';
import { categoryTemplateStatements, categoryTranslationStatements } from './category-template';

/**
 * Datos ficticios y anónimos para el modo demo (`/demo`): el año 2026 entero. Solo se cargan en una BD en memoria
 * que nunca se guarda. Recorren todos los bloques de la hoja mensual y los casos del modelo
 * (ADR-0005): reembolsos que cubren varios gastos, reembolsos imputados al mes anterior,
 * cuotas `n/N`, traspasos a huchas, devoluciones, previstos, presupuestos y un movimiento
 * sin categoría.
 */
export const DEMO_PERIODS = [
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06',
  '2026-07',
  '2026-08',
  '2026-09',
  '2026-10',
  '2026-11',
  '2026-12',
] as const;

/** Subcategorías que solo existen en la demo (grupo de la plantilla, nombre). */
export const DEMO_EXTRA_CATEGORIES = [
  ['Suministros', 'Agua'],
  ['Suministros', 'Internet y móvil'],
  ['Variables', 'Mascotas'],
] as const;

export function loadDemoData(db: SqlDb): void {
  db.transaction(() => new DemoBuilder(db).build());
}

/** Lo que necesita un mes corriente: las cuentas, Alex y los ids de reglas, préstamos y series. */
interface MonthContext {
  readonly main: number;
  readonly travel: number;
  readonly emergency: number;
  readonly alex: number;
  readonly rules: {
    readonly supermarket: number;
    readonly fuel: number;
    readonly streaming: number;
  };
  readonly loans: {
    readonly mortgage: number;
    readonly sofa: number;
    readonly kitchen: number;
    readonly tax: number;
    readonly laptop: number;
    readonly phone: number;
  };
  readonly series: {
    readonly lifeInsurance: number;
    readonly gym: number;
    readonly boiler: number;
    readonly streaming: number;
    readonly fiber: number;
    readonly cloud: number;
    readonly magazine: number;
  };
}

type DemoCategory = string;

/** Lo que cambia de un mes corriente a otro (céntimos, en positivo). */
interface Season {
  /** La factura de luz, que paga entera Alex: más alta en invierno. */
  readonly light: number;
  /** El agua llega cada dos meses (0: este mes no). */
  readonly water: number;
  /** Supermercado de la semana, compra grande (a medias), pescadería y frutería. */
  readonly groceries: readonly [number, number, number, number];
  readonly pharmacy: number;
  /** Día, importe, concepto y si es a medias con Alex (importe par). */
  readonly restaurants: readonly (readonly [number, number, string, boolean])[];
  /** Gastos sueltos del mes: día, importe, concepto y subcategoría. */
  readonly extras: readonly (readonly [number, number, string, DemoCategory])[];
  /** Devoluciones de compras: día, importe, concepto y subcategoría. */
  readonly refunds: readonly (readonly [number, number, string, DemoCategory])[];
  /** Repostajes: el de cada mes y, si hay viaje, otro (0: no). */
  readonly fuel: number;
  readonly fuel2: number;
}

/** Los meses corrientes del año de la demo (julio, agosto y septiembre van aparte). */
const SEASON: Readonly<Partial<Record<number, Season>>> = {
  1: {
    light: 8420,
    water: 0,
    groceries: [2840, 4210, 1190, 1320],
    pharmacy: 1240,
    restaurants: [[24, 3650, 'Pizzería Napoli Demo', false]],
    extras: [
      [8, 9500, 'Outlet Demo - Rebajas', 'Ropa'],
      [15, 1590, 'Librería Demo - Libro', 'Ocio'],
      [19, 3900, 'Academia online Demo - Inglés', 'Estudios'],
    ],
    refunds: [[14, 2000, 'Devolución Outlet Demo', 'Ropa']],
    fuel: 5640,
    fuel2: 0,
  },
  2: {
    light: 7650,
    water: 2790,
    groceries: [2610, 3980, 1260, 1150],
    pharmacy: 860,
    restaurants: [[14, 6800, 'Restaurante La Plaza - San Valentín', true]],
    extras: [
      [7, 1500, 'Cine Demo', 'Ocio'],
      [21, 1220, 'Metro Demo - Abono', 'Transporte público'],
    ],
    refunds: [],
    fuel: 5480,
    fuel2: 0,
  },
  3: {
    light: 6010,
    water: 0,
    groceries: [2750, 4120, 1100, 1280],
    pharmacy: 790,
    restaurants: [[21, 2950, 'Pizzería Napoli Demo', false]],
    extras: [
      [12, 4500, 'ITV Demo - Inspección', 'Coche'],
      [17, 6500, 'Clínica veterinaria Demo - Vacunas', 'Mascotas'],
      [25, 1800, 'Tienda de manualidades Demo', 'Manualidades'],
    ],
    refunds: [],
    fuel: 5720,
    fuel2: 0,
  },
  4: {
    light: 4980,
    water: 2650,
    groceries: [2690, 3860, 1210, 1340],
    pharmacy: 650,
    restaurants: [],
    extras: [
      [11, 4200, 'Tienda de ropa Demo - Primavera', 'Ropa'],
      [26, 2390, 'Vivero Demo - Plantas', 'Hogar'],
    ],
    refunds: [],
    fuel: 5250,
    fuel2: 4980,
  },
  5: {
    light: 4520,
    water: 0,
    groceries: [2580, 3790, 1180, 1410],
    pharmacy: 720,
    restaurants: [[16, 7400, 'Restaurante La Plaza - Comida familiar', true]],
    extras: [
      [9, 14500, 'Taller Demo - Revisión y cambio de aceite', 'Coche'],
      [23, 2800, 'Concierto Demo - Entradas', 'Ocio'],
    ],
    refunds: [],
    fuel: 5560,
    fuel2: 0,
  },
  6: {
    light: 5480,
    water: 3010,
    groceries: [2720, 4050, 1290, 1520],
    pharmacy: 1890,
    restaurants: [[27, 3400, 'Heladería y tapas Demo', false]],
    extras: [
      [6, 5600, 'Tienda de deportes Demo - Bañador y chanclas', 'Ropa'],
      [13, 4500, 'Tienda Demo - Regalo de cumpleaños', 'Regalos'],
    ],
    refunds: [],
    fuel: 5840,
    fuel2: 0,
  },
  10: {
    light: 5120,
    water: 2880,
    groceries: [2770, 4180, 1150, 1230],
    pharmacy: 830,
    restaurants: [[17, 3180, 'Pizzería Napoli Demo', false]],
    extras: [
      [3, 1220, 'Metro Demo - Abono', 'Transporte público'],
      [10, 6500, 'Tienda de ropa Demo - Abrigo', 'Ropa'],
      [24, 1500, 'Cine Demo', 'Ocio'],
    ],
    refunds: [],
    fuel: 5410,
    fuel2: 0,
  },
  11: {
    light: 6890,
    water: 0,
    groceries: [2860, 4330, 1240, 1180],
    pharmacy: 1460,
    restaurants: [[26, 5800, 'Restaurante La Plaza - Cena', true]],
    extras: [
      [4, 38500, 'Aseguradora Demo - Seguro del coche', 'Coche'],
      [13, 2100, 'Tienda de manualidades Demo', 'Manualidades'],
      [27, 8900, 'Tienda online Demo - Black Friday', 'Hogar'],
    ],
    refunds: [],
    fuel: 5530,
    fuel2: 0,
  },
  12: {
    light: 8130,
    water: 2720,
    groceries: [3150, 5620, 2480, 1690],
    pharmacy: 940,
    restaurants: [[19, 9600, 'Restaurante La Plaza - Cena de Navidad', true]],
    extras: [
      [12, 12500, 'Juguetería Demo - Regalos de Navidad', 'Regalos'],
      [15, 8400, 'Perfumería Demo - Regalos de Navidad', 'Regalos'],
      [18, 3200, 'Mercadillo navideño Demo - Decoración', 'Hogar'],
      [20, 4800, 'Tienda de ropa Demo - Fiestas', 'Ropa'],
    ],
    refunds: [[27, 2500, 'Devolución Juguetería Demo', 'Regalos']],
    fuel: 5380,
    fuel2: 5500,
  },
};

interface TxOptions {
  readonly note?: string;
  /** Fecha imputada si el movimiento pertenece a otra fecha. */
  readonly bookedDate?: string;
  readonly ruleId?: number;
}

class DemoBuilder {
  private readonly categoryIds = new Map<string, number>();
  /** El extracto del que salen los movimientos de cada cuenta. */
  private readonly batchIds = new Map<number, number>();
  private movements = 0;

  constructor(private readonly db: SqlDb) {}

  build(): void {
    this.loadCategories();

    const main = this.account('Cuenta principal', 'corriente', 'Banco Demo', '0001', 180000);
    const travel = this.account('Hucha viajes', 'ahorro', 'Banco Online Demo', '0002', 80000);
    const emergency = this.account(
      'Hucha emergencias',
      'ahorro',
      'Banco Online Demo',
      '0003',
      270000,
    );
    const alex = this.insert('INSERT INTO people (name) VALUES (?)', ['Alex']);

    const rules = {
      supermarket: this.rule('Supermercados', 10, 'contiene', 'SUPERMERCADO', 'Comida'),
      fuel: this.rule('Gasolineras', 20, 'contiene', 'GASOLINERA', 'Gasolina'),
      streaming: this.rule(
        'Streaming',
        30,
        'empieza',
        'STREAMING DEMO',
        'Plataformas y suscripciones',
      ),
    };

    const loans = {
      mortgage: this.loan(
        'Hipoteca',
        'hipoteca',
        'Banco Demo',
        main,
        'Cuota hipoteca',
        9000000,
        245,
        41236,
        300,
        '2021-05-01',
        alex,
        20618,
      ),
      sofa: this.loan(
        'Sofá',
        'financiacion',
        'Financiera Demo',
        main,
        'Financiaciones',
        268608,
        0,
        11192,
        24,
        '2025-01-05',
        alex,
        5596,
      ),
      kitchen: this.loan(
        'Muebles de cocina',
        'financiacion',
        'Tienda Demo',
        main,
        'Financiaciones',
        50490,
        0,
        5049,
        10,
        '2025-12-02',
        alex,
        2525,
      ),
      tax: this.loan(
        'Aplazamiento IRPF',
        'aplazamiento',
        'Agencia Tributaria',
        main,
        'Financiaciones',
        158220,
        0,
        13185,
        12,
        '2026-01-05',
        null,
        null,
      ),
      // Las dos que siguen en curso al acabar el año: empiezan en octubre.
      laptop: this.loan(
        'Portátil',
        'financiacion',
        'Tienda de informática Demo',
        main,
        'Financiaciones',
        89904,
        0,
        7492,
        12,
        '2026-10-10',
        null,
        null,
      ),
      phone: this.loan(
        'Móvil',
        'financiacion',
        'Operadora Demo',
        main,
        'Financiaciones',
        79800,
        0,
        3325,
        24,
        '2026-10-20',
        null,
        null,
      ),
    };

    const series = {
      lifeInsurance: this.series(
        main,
        'recibo',
        'Seguro de vida de la hipoteca',
        'manual',
        'confirmada',
        'mensual',
        '2021-05-03',
        -677,
        'Seguros de la vivienda',
      ),
      propertyTax: this.series(
        main,
        'recibo',
        'IBI',
        'manual',
        'confirmada',
        'anual',
        '2026-07-15',
        -32050,
        'Impuestos',
      ),
      homeInsurance: this.series(
        main,
        'recibo',
        'Seguro del hogar',
        'manual',
        'confirmada',
        'anual',
        '2026-08-12',
        -18420,
        'Seguros de la vivienda',
      ),
      wasteTax: this.series(
        main,
        'recibo',
        'Tasa de basuras',
        'manual',
        'confirmada',
        'anual',
        '2026-09-18',
        null,
        'Impuestos',
      ),
      gym: this.series(
        main,
        'suscripcion',
        'Gimnasio Demo',
        'detectada',
        'confirmada',
        'mensual',
        '2025-03-02',
        -3990,
        'Plataformas y suscripciones',
        'GIMNASIO DEMO',
        97,
      ),
    };
    // Un previsto anual de importe desconocido (se cumple en noviembre) y una sugerencia del
    // detector, sin ocurrencias.
    const boiler = this.series(
      main,
      'recibo',
      'Revisión de la caldera',
      'manual',
      'confirmada',
      'anual',
      '2026-11-15',
      null,
      'Hogar',
    );
    // Suscripciones detectadas: la plataforma sube en septiembre y la fibra baja en octubre; la
    // nube es una sugerencia por confirmar y la revista se dio de baja en abril.
    const streaming = this.series(
      main,
      'suscripcion',
      'Streaming Demo',
      'detectada',
      'confirmada',
      'mensual',
      '2026-01-15',
      -1399,
      'Plataformas y suscripciones',
      'STREAMING DEMO',
      92,
    );
    const fiber = this.series(
      main,
      'suscripcion',
      'Fibra y móvil Demo',
      'detectada',
      'confirmada',
      'mensual',
      '2026-01-08',
      -3990,
      'Internet y móvil',
      'OPERADORA DEMO - FIBRA',
      95,
    );
    const cloud = this.series(
      main,
      'suscripcion',
      'Nube Demo',
      'detectada',
      'sugerida',
      'mensual',
      '2026-10-22',
      -299,
      'Plataformas y suscripciones',
      'NUBE DEMO',
      80,
    );
    const magazine = this.series(
      main,
      'suscripcion',
      'Revista Demo',
      'detectada',
      'finalizada',
      'mensual',
      '2026-01-12',
      -499,
      'Plataformas y suscripciones',
      'REVISTA DEMO',
      90,
      '2026-04-12',
    );
    const allSeries = { ...series, boiler, streaming, fiber, cloud, magazine };

    /**
     * Julio, agosto y septiembre: los meses con los casos especiales del modelo (reembolsos que
     * llegan al mes siguiente, pendientes de cobrar, divisiones, devoluciones…).
     */
    const special = (period: string, m: number) => {
      const d = (day: number) => `${period}-${String(day).padStart(2, '0')}`;
      const pick = <T>(values: readonly [T, T, T]): T => values[m] as T;

      // --- Ingresos ---
      this.tx(main, d(10), 185000, 'Nómina - Empresa Demo S.L.', 'Nómina');
      if (m === 0)
        this.tx(main, d(18), 12000, 'Venta de segunda mano - Bicicleta', 'Ingresos extra');
      if (m === 1)
        this.tx(main, d(22), 21437, 'Devolución Agencia Tributaria - IRPF', 'Ingresos extra');
      if (m === 2) this.tx(main, d(26), 2500, 'Transferencia recibida - Concepto pendiente', null);

      // --- Ahorro: traspasos a las huchas ---
      this.transfer(main, travel, d(1), 10000, 'Traspaso a Hucha viajes');
      this.transfer(
        main,
        emergency,
        d(5),
        pick([5000, 5000, 10000]),
        'Traspaso a Hucha emergencias',
      );

      // --- Hipoteca y vivienda ---
      const mortgage = this.tx(
        main,
        d(1),
        -41236,
        'Préstamo hipotecario - Banco Demo',
        'Cuota hipoteca',
      );
      this.installment(loans.mortgage, 63 + m, d(1), 41236, mortgage);
      this.share(mortgage, alex, 20618);
      const life = this.tx(
        main,
        d(3),
        -677,
        'Seguro de vida - Aseguradora Demo',
        'Seguros de la vivienda',
      );
      this.occurrence(series.lifeInsurance, d(3), life);
      this.share(life, alex, 338);
      const mortgageBizum =
        m < 2
          ? this.tx(
              main,
              d(4),
              20956,
              'Bizum recibido - Alex - Hipoteca y seguro',
              'Cuota hipoteca',
            )
          : this.tx(
              main,
              '2026-10-02',
              20956,
              'Bizum recibido - Alex - Hipoteca y seguro',
              'Cuota hipoteca',
              {
                bookedDate: '2026-09-04',
                note: 'Llega en octubre, pero devuelve la cuota de septiembre.',
              },
            );
      this.reimburse(mortgageBizum, [
        [mortgage, 20618],
        [life, 338],
      ]);
      if (m === 0) {
        const ibi = this.tx(main, d(15), -32050, 'IBI - Ayuntamiento', 'Impuestos');
        this.occurrence(series.propertyTax, d(15), ibi);
        this.share(ibi, alex, 16025);
        this.reimburse(this.tx(main, d(20), 16025, 'Bizum recibido - Alex - IBI', 'Impuestos'), [
          [ibi, 16025],
        ]);
      }
      if (m === 1) {
        // Pendiente de cobrar: Alex aún no ha devuelto su mitad.
        const home = this.tx(
          main,
          d(12),
          -18420,
          'Seguro del hogar - Aseguradora Demo',
          'Seguros de la vivienda',
        );
        this.occurrence(series.homeInsurance, d(12), home);
        this.share(home, alex, 9210);
      }
      if (m === 2) {
        const waste = this.tx(main, d(18), -7800, 'Tasa de basuras - Ayuntamiento', 'Impuestos');
        this.occurrence(series.wasteTax, d(18), waste);
      }

      // --- Préstamos y financiaciones ---
      const sofa = this.tx(
        main,
        d(5),
        -11192,
        `Financiación sofá - Financiera Demo - ${19 + m}/24`,
        'Financiaciones',
      );
      this.installment(loans.sofa, 19 + m, d(5), 11192, sofa);
      this.share(sofa, alex, 5596);
      const kitchen = this.tx(
        main,
        d(2),
        -5049,
        `Financiación cocina - Tienda Demo - ${8 + m}/10`,
        'Financiaciones',
      );
      this.installment(loans.kitchen, 8 + m, d(2), 5049, kitchen);
      this.share(kitchen, alex, 2525);
      this.reimburse(
        this.tx(main, d(12), 8121, 'Bizum recibido - Alex - Financiaciones', 'Financiaciones'),
        [
          [sofa, 5596],
          [kitchen, 2525],
        ],
      );
      const tax = this.tx(
        main,
        d(5),
        -13185,
        `Aplazamiento IRPF - Agencia Tributaria - ${7 + m}/12`,
        'Financiaciones',
      );
      this.installment(loans.tax, 7 + m, d(5), 13185, tax);
      const gym = this.tx(
        main,
        d(2),
        -3990,
        'Gimnasio Demo - Cuota mensual',
        'Plataformas y suscripciones',
      );
      this.occurrence(series.gym, d(2), gym);
      const streamingTx = this.tx(
        main,
        d(15),
        pick([-1299, -1299, -1399]),
        'Streaming Demo - Suscripción',
        'Plataformas y suscripciones',
        {
          ruleId: rules.streaming,
        },
      );
      this.occurrence(allSeries.streaming, d(15), streamingTx);
      this.tx(main, d(20), -1000, 'ONG Demo - Cuota de socio', 'Donaciones y colaboraciones');
      if (m === 1) this.tx(main, d(31), -250, 'Comisión de mantenimiento', 'Otros');

      // --- Suministros ---
      const community = this.tx(
        main,
        d(5),
        -4000,
        'Comunidad de propietarios - Cuota',
        'Comunidad de vecinos',
      );
      this.share(community, alex, 2000);
      this.reimburse(
        this.tx(main, d(6), 2000, 'Bizum recibido - Alex - Comunidad', 'Comunidad de vecinos'),
        [[community, 2000]],
      );
      const power = pick([5215, 6130, 4870]);
      const light = this.tx(main, d(23), -power, 'Eléctrica Demo - Factura de luz', 'Luz');
      this.share(light, alex, power); // La luz la paga entera Alex.
      this.reimburse(this.tx(main, d(25), power, 'Bizum recibido - Alex - Luz', 'Luz'), [
        [light, power],
      ]);
      this.occurrence(
        allSeries.fiber,
        d(8),
        this.tx(main, d(8), -4500, 'Operadora Demo - Fibra y móvil', 'Internet y móvil'),
      );
      if (m === 1) {
        const water = this.tx(main, d(19), -2840, 'Aguas Demo - Factura bimestral', 'Agua');
        this.share(water, alex, 1420);
        this.reimburse(this.tx(main, d(21), 1420, 'Bizum recibido - Alex - Agua', 'Agua'), [
          [water, 1420],
        ]);
      }

      // --- Variables ---
      this.tx(main, d(3), -2710, 'Supermercado Barrio', 'Comida', { ruleId: rules.supermarket });
      this.tx(main, d(9), -1075, 'Mercado Central - Pescadería', 'Comida');
      const groceries = this.tx(main, d(17), -3929, 'Supermercado Barrio', 'Comida', {
        ruleId: rules.supermarket,
      });
      this.share(groceries, alex, 3929);
      if (m < 2) {
        this.reimburse(this.tx(main, d(27), 3929, 'Bizum recibido - Alex - Compra', 'Comida'), [
          [groceries, 3929],
        ]);
      }
      this.tx(main, d(25), -1250, 'Frutería La Huerta', 'Comida');
      if (m === 2) {
        // Lo del mercado y la fruta no se reparte ticket a ticket: Alex devuelve su mitad a
        // la subcategoría.
        this.reimburseToCategory(
          this.tx(main, d(26), 1163, 'Bizum recibido - Alex - Mercado y fruta', 'Comida'),
          'Comida',
          1163,
        );
      }

      this.tx(main, d(23), -791, 'Farmacia Centro', 'Cuidado personal');
      if (m === 0) this.tx(main, d(11), -2500, 'Peluquería Demo', 'Cuidado personal');
      if (m === 1) this.tx(main, d(4), -4600, 'Centro de bienestar - Masaje', 'Cuidado personal');

      if (m === 1) {
        const dinner = this.tx(main, d(24), -7000, 'Restaurante La Plaza - Cena', 'Restaurantes');
        this.share(dinner, alex, 3500);
        this.reimburse(this.tx(main, d(27), 3500, 'Bizum recibido - Alex - Cena', 'Restaurantes'), [
          [dinner, 3500],
        ]);
      }
      if (m === 2) this.tx(main, d(13), -3240, 'Pizzería Demo', 'Restaurantes');

      if (m === 0) this.tx(main, d(16), -1855, 'Ferretería Demo', 'Hogar');
      if (m === 1) {
        // Una sola compra con cosas de dos subcategorías: se divide en submovimientos, y lo de
        // casa es a medias con Alex, que aún no ha devuelto su parte (ADR-0019).
        const bazaar = this.tx(main, d(20), -1180, 'Bazar Demo - Organizadores', 'Hogar');
        this.split(bazaar, 'ORGANIZADORES', 'Hogar', -880, { person: alex, expected: 440 });
        this.split(bazaar, 'PAPEL DE REGALO', 'Regalos', -300);
      }
      if (m === 2) {
        const curtains = this.tx(main, d(28), -13093, 'Tienda de muebles Demo - Cortinas', 'Hogar');
        this.share(curtains, alex, 6547);
        this.reimburse(
          this.tx(main, '2026-10-03', 6547, 'Bizum recibido - Alex - Cortinas', 'Hogar', {
            bookedDate: '2026-09-28',
            note: 'Llega en octubre, pero devuelve un gasto de septiembre.',
          }),
          [[curtains, 6547]],
        );
      }

      if (m === 0) this.tx(main, d(21), -1325, 'Librería Demo - Libro', 'Ocio');
      if (m === 1) this.tx(main, d(9), -1500, 'Cine Demo', 'Ocio');
      if (m === 2) this.tx(main, d(21), -1000, 'Bizum enviado - Entradas concierto', 'Ocio');
      if (m === 1) this.tx(main, d(13), -2240, 'Tienda de manualidades Demo', 'Manualidades');
      if (m === 2) this.tx(main, d(1), -4900, 'Academia online Demo - Curso', 'Estudios');

      if (m === 0) {
        this.tx(main, d(16), -8000, 'Tienda de ropa Demo', 'Ropa');
        this.tx(main, d(23), 1800, 'Devolución Tienda de ropa Demo', 'Ropa');
      }
      if (m === 2) {
        this.tx(main, d(16), -3599, 'Zapatería Demo', 'Ropa');
        this.tx(main, d(23), 3599, 'Devolución Zapatería Demo', 'Ropa');
      }

      if (m === 1)
        this.tx(travel, d(14), -17000, 'Hotel Costa Demo - Fin de semana', 'Escapadas y viajes');

      if (m === 1) this.tx(main, d(2), -4500, 'Joyería Demo - Regalo aniversario', 'Regalos');
      if (m === 2) {
        this.tx(main, d(19), -4000, 'Tienda Demo - Regalo de cumpleaños', 'Regalos');
        this.tx(main, d(20), 18000, 'Bizum recibido - Familia - Regalo', 'Regalos');
      }

      this.tx(main, d(10), -1515, 'Tienda de animales Demo - Pienso', 'Mascotas');
      if (m === 1) this.tx(main, d(3), -14000, 'Clínica veterinaria Demo', 'Mascotas');

      this.tx(main, d(6), -5500, 'Gasolinera Demo', 'Gasolina', { ruleId: rules.fuel });
      if (m !== 1) this.tx(main, d(18), -650, 'Parking Centro', 'Coche');
    };

    const ctx: MonthContext = { main, travel, emergency, alex, rules, loans, series: allSeries };
    DEMO_PERIODS.forEach((period, i) => {
      const month = i + 1;
      if (month >= 7 && month <= 9) special(period, month - 7);
      else this.regularMonth(ctx, period, month);

      // --- Presupuesto del mes ---
      for (const [category, cents] of [
        ['Comida', 15000],
        ['Restaurantes', 8000],
        ['Ocio', 5000],
        ['Ropa', 6000],
        ['Gasolina', 8000],
        ['Cuidado personal', 6000],
      ] as const) {
        this.db.run('INSERT INTO budgets (category_id, period, amount_cents) VALUES (?, ?, ?)', [
          this.category(category),
          period,
          cents,
        ]);
      }
    });
  }

  /**
   * Un mes corriente (todos menos julio, agosto y septiembre): lo fijo de cada mes, con Alex
   * devolviendo su parte a tiempo, y lo que cambia con la estación (la luz en invierno, las
   * rebajas, la Semana Santa, las pagas extra, la Navidad…). Las cifras de cada mes salen de
   * `SEASON`.
   */
  private regularMonth(ctx: MonthContext, period: string, month: number): void {
    const { main, travel, emergency, alex, rules, loans, series } = ctx;
    const d = (day: number) => `${period}-${String(day).padStart(2, '0')}`;
    const season = SEASON[month];
    if (!season) throw new RangeError(`Mes de demo no válido: ${month}`);

    // --- Ingresos ---
    this.tx(main, d(10), 185000, 'Nómina - Empresa Demo S.L.', 'Nómina');
    if (month === 6 || month === 12) {
      this.tx(main, d(20), 185000, 'Paga extra - Empresa Demo S.L.', 'Nómina');
    }
    if (month === 3)
      this.tx(main, d(14), 9000, 'Venta de segunda mano - Consola', 'Ingresos extra');
    if (month === 5) {
      this.tx(main, d(28), 4350, 'Intereses - Cuenta remunerada Banco Demo', 'Ingresos extra');
    }

    // --- Ahorro: traspasos a las huchas; con las pagas extra, un pellizco a emergencias ---
    this.transfer(main, travel, d(1), 10000, 'Traspaso a Hucha viajes');
    this.transfer(main, emergency, d(5), 5000, 'Traspaso a Hucha emergencias');
    if (month === 6 || month === 12) {
      this.transfer(main, emergency, d(21), 60000, 'Traspaso a Hucha emergencias - Paga extra');
    }

    // --- Hipoteca y vivienda: la cuota y el seguro, a medias con Alex ---
    const mortgage = this.tx(
      main,
      d(1),
      -41236,
      'Préstamo hipotecario - Banco Demo',
      'Cuota hipoteca',
    );
    this.installment(loans.mortgage, 56 + month, d(1), 41236, mortgage);
    this.share(mortgage, alex, 20618);
    const life = this.tx(
      main,
      d(3),
      -677,
      'Seguro de vida - Aseguradora Demo',
      'Seguros de la vivienda',
    );
    this.occurrence(series.lifeInsurance, d(3), life);
    this.share(life, alex, 338);
    this.reimburse(
      this.tx(main, d(4), 20956, 'Bizum recibido - Alex - Hipoteca y seguro', 'Cuota hipoteca'),
      [
        [mortgage, 20618],
        [life, 338],
      ],
    );

    // --- Préstamos y financiaciones ---
    const sofa = this.tx(
      main,
      d(5),
      -11192,
      `Financiación sofá - Financiera Demo - ${12 + month}/24`,
      'Financiaciones',
    );
    this.installment(loans.sofa, 12 + month, d(5), 11192, sofa);
    this.share(sofa, alex, 5596);
    // La cocina se termina de pagar en septiembre (10/10).
    const kitchen =
      month < 7
        ? this.tx(
            main,
            d(2),
            -5049,
            `Financiación cocina - Tienda Demo - ${1 + month}/10`,
            'Financiaciones',
          )
        : null;
    if (kitchen !== null) {
      this.installment(loans.kitchen, 1 + month, d(2), 5049, kitchen);
      this.share(kitchen, alex, 2525);
    }
    this.reimburse(
      this.tx(
        main,
        d(12),
        kitchen === null ? 5596 : 8121,
        'Bizum recibido - Alex - Financiaciones',
        'Financiaciones',
      ),
      kitchen === null
        ? [[sofa, 5596]]
        : [
            [sofa, 5596],
            [kitchen, 2525],
          ],
    );
    const tax = this.tx(
      main,
      d(5),
      -13185,
      `Aplazamiento IRPF - Agencia Tributaria - ${month}/12`,
      'Financiaciones',
    );
    this.installment(loans.tax, month, d(5), 13185, tax);
    const gym = this.tx(
      main,
      d(2),
      -3990,
      'Gimnasio Demo - Cuota mensual',
      'Plataformas y suscripciones',
    );
    this.occurrence(series.gym, d(2), gym);
    // La plataforma subió de precio en septiembre.
    const streaming = this.tx(
      main,
      d(15),
      month < 9 ? -1299 : -1399,
      'Streaming Demo - Suscripción',
      'Plataformas y suscripciones',
      { ruleId: rules.streaming },
    );
    this.occurrence(series.streaming, d(15), streaming);
    if (month <= 4) {
      const magazine = this.tx(
        main,
        d(12),
        -499,
        'Revista Demo - Suscripción digital',
        'Plataformas y suscripciones',
      );
      this.occurrence(series.magazine, d(12), magazine);
    }
    if (month >= 10) {
      const cloud = this.tx(
        main,
        d(22),
        -299,
        'Nube Demo - Almacenamiento',
        'Plataformas y suscripciones',
      );
      this.occurrence(series.cloud, d(22), cloud);
      // El portátil y el móvil, financiados desde octubre.
      const laptop = this.tx(
        main,
        d(10),
        -7492,
        `Financiación portátil - Tienda de informática Demo - ${month - 9}/12`,
        'Financiaciones',
      );
      this.installment(loans.laptop, month - 9, d(10), 7492, laptop);
      const phone = this.tx(
        main,
        d(20),
        -3325,
        `Financiación móvil - Operadora Demo - ${month - 9}/24`,
        'Financiaciones',
      );
      this.installment(loans.phone, month - 9, d(20), 3325, phone);
    }
    this.tx(main, d(20), -1000, 'ONG Demo - Cuota de socio', 'Donaciones y colaboraciones');
    if (month === 12) {
      this.tx(
        main,
        d(22),
        -5000,
        'Banco de Alimentos Demo - Donativo',
        'Donaciones y colaboraciones',
      );
    }

    // --- Suministros ---
    const community = this.tx(
      main,
      d(5),
      -4000,
      'Comunidad de propietarios - Cuota',
      'Comunidad de vecinos',
    );
    this.share(community, alex, 2000);
    this.reimburse(
      this.tx(main, d(6), 2000, 'Bizum recibido - Alex - Comunidad', 'Comunidad de vecinos'),
      [[community, 2000]],
    );
    const light = this.tx(main, d(23), -season.light, 'Eléctrica Demo - Factura de luz', 'Luz');
    this.share(light, alex, season.light); // La luz la paga entera Alex.
    this.reimburse(this.tx(main, d(25), season.light, 'Bizum recibido - Alex - Luz', 'Luz'), [
      [light, season.light],
    ]);
    // La operadora bajó la tarifa en octubre.
    this.occurrence(
      series.fiber,
      d(8),
      this.tx(
        main,
        d(8),
        month < 10 ? -4500 : -3990,
        'Operadora Demo - Fibra y móvil',
        'Internet y móvil',
      ),
    );
    if (season.water > 0) {
      const water = this.tx(main, d(19), -season.water, 'Aguas Demo - Factura bimestral', 'Agua');
      const half = Math.round(season.water / 2);
      this.share(water, alex, half);
      this.reimburse(this.tx(main, d(21), half, 'Bizum recibido - Alex - Agua', 'Agua'), [
        [water, half],
      ]);
    }

    // --- Variables: la compra, a medias la grande con Alex ---
    const [weekly, big, market, fruit] = season.groceries;
    this.tx(main, d(3), -weekly, 'Supermercado Barrio', 'Comida', { ruleId: rules.supermarket });
    this.tx(main, d(9), -market, 'Mercado Central - Pescadería', 'Comida');
    const groceries = this.tx(main, d(17), -big, 'Supermercado Barrio', 'Comida', {
      ruleId: rules.supermarket,
    });
    this.share(groceries, alex, big);
    this.reimburse(this.tx(main, d(27), big, 'Bizum recibido - Alex - Compra', 'Comida'), [
      [groceries, big],
    ]);
    this.tx(main, d(25), -fruit, 'Frutería La Huerta', 'Comida');

    this.tx(main, d(23), -season.pharmacy, 'Farmacia Centro', 'Cuidado personal');
    if (month % 2 === 1) this.tx(main, d(11), -2500, 'Peluquería Demo', 'Cuidado personal');

    for (const [day, cents, description, shared] of season.restaurants) {
      const meal = this.tx(main, d(day), -cents, description, 'Restaurantes');
      if (shared) {
        this.share(meal, alex, cents / 2);
        this.reimburse(
          this.tx(main, d(day + 2), cents / 2, 'Bizum recibido - Alex - Cena', 'Restaurantes'),
          [[meal, cents / 2]],
        );
      }
    }
    for (const [day, cents, description, category] of season.extras) {
      this.tx(main, d(day), -cents, description, category);
    }
    for (const [day, cents, description, category] of season.refunds) {
      this.tx(main, d(day), cents, description, category);
    }
    if (month === 4) {
      // Semana Santa: una escapada pagada desde la hucha de viajes.
      this.tx(travel, d(2), -24000, 'Casa rural Demo - Semana Santa', 'Escapadas y viajes');
      this.tx(travel, d(4), -3850, 'Restaurante Asador Demo - Semana Santa', 'Escapadas y viajes');
    }
    if (month === 12) {
      this.tx(travel, d(28), -15600, 'Hotel Montaña Demo - Fin de año', 'Escapadas y viajes');
    }

    this.tx(main, d(10), -1515, 'Tienda de animales Demo - Pienso', 'Mascotas');

    // --- Transporte ---
    this.tx(main, d(6), -season.fuel, 'Gasolinera Demo', 'Gasolina', { ruleId: rules.fuel });
    if (season.fuel2 > 0) {
      this.tx(main, d(22), -season.fuel2, 'Gasolinera Demo', 'Gasolina', { ruleId: rules.fuel });
    }
    if (month % 3 !== 0) this.tx(main, d(18), -650, 'Parking Centro', 'Coche');
    if (month === 11) {
      const boiler = this.tx(
        main,
        d(15),
        -9500,
        'Servicio técnico Demo - Revisión de la caldera',
        'Hogar',
      );
      this.occurrence(series.boiler, d(15), boiler);
    }
  }

  private loadCategories(): void {
    for (const statement of categoryTemplateStatements())
      this.db.run(statement.sql, statement.bind);
    DEMO_EXTRA_CATEGORIES.forEach(([group, name], i) =>
      this.db.run(
        `INSERT INTO categories (parent_id, name, kind, sort_order)
         SELECT p.id, ?, (SELECT kind FROM categories s WHERE s.parent_id = p.id LIMIT 1), ?
         FROM categories p WHERE p.parent_id IS NULL AND p.name = ?`,
        [name, 100 + i, group],
      ),
    );
    for (const statement of categoryTranslationStatements()) {
      this.db.run(statement.sql, statement.bind);
    }
    for (const row of this.db.rows('SELECT id, name FROM categories WHERE parent_id IS NOT NULL')) {
      this.categoryIds.set(String(row['name']), Number(row['id']));
    }
  }

  private category(name: string): number {
    const id = this.categoryIds.get(name);
    if (id === undefined) throw new Error(`Categoría demo desconocida: ${name}`);
    return id;
  }

  private insert(sql: string, bind: readonly (string | number | null)[]): number {
    this.db.run(sql, bind);
    return this.db.lastInsertId();
  }

  private account(
    name: string,
    kind: string,
    institution: string,
    last4: string,
    opening: number,
  ): number {
    return this.insert(
      `INSERT INTO accounts (name, kind, institution, iban_last4, opening_balance_cents, opening_date)
       VALUES (?, ?, ?, ?, ?, '2025-12-31')`,
      [name, kind, institution, last4, opening],
    );
  }

  private rule(
    name: string,
    priority: number,
    operator: string,
    pattern: string,
    category: string,
  ): number {
    return this.insert(
      `INSERT INTO rules (name, priority, operator, pattern, sign, category_id) VALUES (?, ?, ?, ?, 'gasto', ?)`,
      [name, priority, operator, pattern, this.category(category)],
    );
  }

  private loan(
    name: string,
    kind: string,
    lender: string,
    account: number,
    category: string,
    principal: number,
    rateBp: number,
    installment: number,
    total: number,
    firstDue: string,
    person: number | null,
    shared: number | null,
  ): number {
    return this.insert(
      `INSERT INTO loans (name, kind, lender, account_id, category_id, principal_cents, annual_rate_bp,
         installment_cents, installments_total, first_due_date, shared_person_id, shared_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        kind,
        lender,
        account,
        this.category(category),
        principal,
        rateBp,
        installment,
        total,
        firstDue,
        person,
        shared,
      ],
    );
  }

  private series(
    account: number,
    kind: 'suscripcion' | 'recibo',
    name: string,
    source: string,
    status: string,
    frequency: string,
    anchor: string,
    expected: number | null,
    category: string,
    merchantKey: string | null = null,
    confidence: number | null = null,
    endDate: string | null = null,
  ): number {
    return this.insert(
      `INSERT INTO recurring_series (account_id, kind, name, source, status, frequency, anchor_date,
         expected_amount_cents, category_id, merchant_key, confidence_pct, end_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        account,
        kind,
        name,
        source,
        status,
        frequency,
        anchor,
        expected,
        this.category(category),
        merchantKey,
        confidence,
        endDate,
      ],
    );
  }

  private tx(
    account: number,
    date: string,
    cents: number,
    description: string,
    category: string | null,
    options: TxOptions = {},
  ): number {
    const source = category === null ? 'ninguna' : options.ruleId ? 'regla' : 'manual';
    return this.insert(
      `INSERT INTO transactions (account_id, op_date, booked_date, amount_cents, description, note,
         category_id, category_source, rule_id, origin, import_batch_id, dedupe_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'importado', ?, ?)`,
      [
        account,
        date,
        options.bookedDate ?? null,
        cents,
        description,
        options.note ?? null,
        category === null ? null : this.category(category),
        source,
        options.ruleId ?? null,
        this.batch(account),
        `demo${String(++this.movements).padStart(60, '0')}`,
      ],
    );
  }

  /** Los movimientos de la demo son de un extracto, no añadidos a mano (ADR-0045). */
  private batch(account: number): number {
    const known = this.batchIds.get(account);
    if (known !== undefined) return known;
    const id = this.insert(
      `INSERT INTO import_batches (account_id, bank_profile, file_name, file_sha256, date_from,
         date_to, rows_total, rows_new, rows_duplicate, rows_error)
       VALUES (?, 'demo', 'demo-2026.xls', ?, '2026-01-01', '2026-12-31', 0, 0, 0, 0)`,
      [account, '0'.repeat(64)],
    );
    this.batchIds.set(account, id);
    return id;
  }

  private transfer(
    from: number,
    to: number,
    date: string,
    cents: number,
    description: string,
  ): void {
    const outgoing = this.tx(from, date, -cents, description, 'Aportación a ahorro');
    const incoming = this.tx(to, date, cents, description, 'Aportación a ahorro');
    this.db.run('INSERT INTO transfers (outgoing_tx_id, incoming_tx_id) VALUES (?, ?)', [
      outgoing,
      incoming,
    ]);
  }

  private share(expense: number, person: number, expected: number): void {
    this.db.run(
      'INSERT INTO shared_expenses (transaction_id, person_id, expected_cents) VALUES (?, ?, ?)',
      [expense, person, expected],
    );
  }

  private reimburse(
    reimbursement: number,
    allocations: readonly (readonly [number, number])[],
  ): void {
    for (const [expense, cents] of allocations) {
      this.db.run(
        'INSERT INTO reimbursements (expense_tx_id, reimbursement_tx_id, amount_cents) VALUES (?, ?, ?)',
        [expense, reimbursement, cents],
      );
    }
  }

  private split(
    parent: number,
    description: string,
    category: string,
    cents: number,
    shared?: { readonly person: number; readonly expected: number },
  ): void {
    this.db.run(
      `INSERT INTO transaction_splits (transaction_id, description, category_id, amount_cents,
         shared_person_id, shared_expected_cents)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        parent,
        description,
        this.category(category),
        cents,
        shared?.person ?? null,
        shared?.expected ?? null,
      ],
    );
  }

  private reimburseToCategory(reimbursement: number, category: string, cents: number): void {
    this.db.run(
      'INSERT INTO reimbursements (category_id, reimbursement_tx_id, amount_cents) VALUES (?, ?, ?)',
      [this.category(category), reimbursement, cents],
    );
  }

  private installment(loan: number, number: number, due: string, cents: number, tx: number): void {
    this.db.run(
      `INSERT INTO loan_installments (loan_id, number, due_date, amount_cents, transaction_id)
       VALUES (?, ?, ?, ?, ?)`,
      [loan, number, due, cents, tx],
    );
  }

  private occurrence(series: number, due: string, tx: number): void {
    this.db.run(
      `INSERT INTO recurring_occurrences (series_id, due_date, status, transaction_id)
       VALUES (?, ?, 'cumplida', ?)`,
      [series, due, tx],
    );
  }
}
