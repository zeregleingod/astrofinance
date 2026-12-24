import { fill, fillCount } from './fill-text';

describe('fill', () => {
  it('rellena las llaves y deja las que no conoce', () => {
    expect(fill('día {day} de {month}', { day: 5 })).toBe('día 5 de {month}');
  });
});

describe('fillCount', () => {
  const texts = { one: '1 en {place}', many: '{count} en {place}' };

  it('elige el texto de uno o de varios', () => {
    expect(fillCount(texts, 1, { place: 'casa' })).toBe('1 en casa');
    expect(fillCount(texts, 3, { place: 'casa' })).toBe('3 en casa');
    expect(fillCount({ one: 'uno', many: '{count}' }, 0)).toBe('0');
  });
});
