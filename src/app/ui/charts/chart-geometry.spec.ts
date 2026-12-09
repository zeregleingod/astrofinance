import {
  areaPath,
  barPath,
  linePath,
  niceScale,
  rectPath,
  spreadLabels,
  stepMonth,
  stepPath,
} from './chart-geometry';

describe('niceScale', () => {
  it('redondea a pasos de 1, 2, 2,5 o 5 y empieza en cero', () => {
    expect(niceScale(0, 462_000)).toEqual({
      min: 0,
      max: 500_000,
      ticks: [0, 100_000, 200_000, 300_000, 400_000, 500_000],
    });
    expect(niceScale(12_000, 31_000)).toEqual({
      min: 0,
      max: 40_000,
      ticks: [0, 10_000, 20_000, 30_000, 40_000],
    });
  });

  it('incluye los negativos con el cero dentro', () => {
    const scale = niceScale(-16_200, 262_200);
    expect(scale.min).toBe(-100_000);
    expect(scale.max).toBe(300_000);
    expect(scale.ticks).toContain(0);
  });

  it('sin datos (todo cero) da al menos un paso de 1 €', () => {
    expect(niceScale(0, 0)).toEqual({ min: 0, max: 100, ticks: [0, 100] });
  });
});

describe('spreadLabels', () => {
  it('deja donde están las que no chocan', () => {
    expect(spreadLabels([10, 100, 50], 20, 0, 200)).toEqual([10, 100, 50]);
  });

  it('separa las que chocan sin cambiar su orden', () => {
    expect(spreadLabels([100, 105], 20, 0, 200)).toEqual([100, 120]);
  });

  it('las sube si se salen por abajo y las baja si se salen por arriba', () => {
    expect(spreadLabels([195, 190], 20, 0, 200)).toEqual([200, 180]);
    expect(spreadLabels([0, 2], 20, 10, 200)).toEqual([10, 30]);
  });
});

describe('linePath y areaPath', () => {
  const points = [{ x: 0, y: 10 }, { x: 10, y: 20 }, null, { x: 30, y: 5 }, { x: 40, y: 6 }];

  it('corta la línea donde falta el dato', () => {
    expect(linePath(points)).toBe('M0,10L10,20M30,5L40,6');
  });

  it('cierra el área de cada tramo contra la base', () => {
    expect(areaPath(points, 50)).toBe('M0,10L10,20L10,50L0,50ZM30,5L40,6L40,50L30,50Z');
  });

  it('un punto suelto no tiene área', () => {
    expect(areaPath([{ x: 0, y: 1 }, null], 50)).toBe('');
  });
});

describe('barPath', () => {
  it('redondea el extremo de arriba de una columna positiva y deja recta la base', () => {
    expect(barPath(10, 100, 40, 20)).toBe('M10,100V44Q10,40 14,40H26Q30,40 30,44V100Z');
  });

  it('en una negativa redondea el extremo de abajo', () => {
    expect(barPath(10, 100, 130, 20)).toBe('M10,100V126Q10,130 14,130H26Q30,130 30,126V100Z');
  });

  it('no pasa del radio que cabe y sin altura no dibuja nada', () => {
    expect(barPath(0, 10, 8, 20)).toBe('M0,10V10Q0,8 2,8H18Q20,8 20,10V10Z');
    expect(barPath(0, 10, 10, 20)).toBe('');
  });
});

describe('rectPath', () => {
  it('dibuja el tramo entre dos alturas, en cualquier orden', () => {
    expect(rectPath(5, 80, 50, 10)).toBe('M5,80V50H15V80Z');
    expect(rectPath(5, 50, 80, 10)).toBe('M5,80V50H15V80Z');
    expect(rectPath(5, 50, 50, 10)).toBe('');
  });
});

describe('stepMonth', () => {
  const months = [0, 1, 3, 4];

  it('sin mes activo, las flechas van al último con dato', () => {
    expect(stepMonth(months, null, 'ArrowLeft')).toBe(4);
    expect(stepMonth(months, null, 'ArrowRight')).toBe(4);
  });

  it('salta los meses sin dato y se para en los extremos', () => {
    expect(stepMonth(months, 1, 'ArrowRight')).toBe(3);
    expect(stepMonth(months, 3, 'ArrowLeft')).toBe(1);
    expect(stepMonth(months, 4, 'ArrowRight')).toBe(4);
    expect(stepMonth(months, 0, 'ArrowLeft')).toBe(0);
    expect(stepMonth(months, 3, 'Home')).toBe(0);
    expect(stepMonth(months, 0, 'End')).toBe(4);
  });

  it('otras teclas no mueven', () => {
    expect(stepMonth(months, 1, 'Enter')).toBeUndefined();
    expect(stepMonth([], null, 'ArrowLeft')).toBeUndefined();
  });
});

describe('stepPath', () => {
  it('mantiene cada valor hasta el punto siguiente y cambia en vertical', () => {
    expect(
      stepPath([
        { x: 0, y: 10 },
        { x: 10, y: 10 },
        { x: 20, y: 4 },
      ]),
    ).toBe('M0,10H10V10H20V4');
  });

  it('un punto suelto es un trazo corto; sin puntos, nada', () => {
    expect(stepPath([{ x: 5, y: 3 }])).toBe('M5,3H6');
    expect(stepPath([])).toBe('');
  });
});
