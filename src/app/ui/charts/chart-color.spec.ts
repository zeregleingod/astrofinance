import { colorAttr, isTone, toneClass } from './chart-color';

describe('chart-color', () => {
  it('un hexadecimal va como atributo y sin clases', () => {
    expect(isTone('#E9675A')).toBe(false);
    expect(colorAttr('#E9675A')).toBe('#E9675A');
    expect(toneClass('#E9675A')).toBe('');
  });

  it('un tono del tema va como clase y sin atributo', () => {
    expect(isTone('income')).toBe(true);
    expect(colorAttr('income')).toBeNull();
    expect(toneClass('income')).toBe('toned af-tone-income');
  });
});
