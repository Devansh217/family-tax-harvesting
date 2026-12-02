import { describe, expect, it } from 'vitest';
import { nominalReturn } from './returns';
import { FY_2026_27 as R } from './rules';

describe('assumed returns', () => {
  it('turns real returns into nominal ones with the scenario’s inflation', () => {
    expect(nominalReturn('equity', R, 'base')).toBeCloseTo(0.1104, 4);
    expect(nominalReturn('conservative_hybrid', R, 'base')).toBeCloseTo(0.078, 4);
    expect(nominalReturn('fd', R, 'base')).toBeCloseTo(0.0673, 4);
    expect(nominalReturn('ppf', R, 'base')).toBe(0.071);
    expect(nominalReturn('equity', R, 'conservative')).toBeLessThan(nominalReturn('equity', R, 'base'));
    expect(nominalReturn('equity', R, 'base')).toBeLessThan(nominalReturn('equity', R, 'optimistic'));
  });
});
