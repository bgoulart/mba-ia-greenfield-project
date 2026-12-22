import { generatePublicId } from './public-id.util';

describe('generatePublicId', () => {
  const sample = Array.from({ length: 100_000 }, () => generatePublicId());

  it('should generate 11 base62 characters', () => {
    for (const id of sample) {
      expect(id).toMatch(/^[0-9A-Za-z]{11}$/);
    }
  });

  it('should not collide in a large sample', () => {
    expect(new Set(sample).size).toBe(sample.length);
  });

  it('should use the whole alphabet', () => {
    expect(new Set(sample.join('')).size).toBe(62);
  });
});
