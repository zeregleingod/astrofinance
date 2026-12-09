import { fill } from './fill-text';

describe('fill', () => {
  it('rellena las llaves y deja las que no conoce', () => {
    expect(fill('día {day} de {month}', { day: 5 })).toBe('día 5 de {month}');
  });
});
