import { describe, expect, it } from 'vitest';
import { countryOf, geoParams } from '../src/geo.js';

describe('geo params', () => {
  it('derives the country from the number prefix and leaves state, city and zip empty', () => {
    expect(countryOf('+4500000001')).toBe('DK');
    expect(countryOf('+14155550100')).toBe('US');
    expect(countryOf('+999123')).toBe('');
    expect(geoParams('+4500000001', '+14155550100')).toMatchObject({ FromCountry: 'DK', CallerCountry: 'DK', ToCountry: 'US', CalledCountry: 'US', FromState: '', ToCity: '', CalledZip: '' });
  });
});
