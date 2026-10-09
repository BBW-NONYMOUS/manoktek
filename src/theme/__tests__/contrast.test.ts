import { contrastRatio } from '../contrast';
import { palettes } from '../tokens';

const AA = 4.5;

describe.each(['light', 'dark'] as const)('%s palette meets WCAG AA', (scheme) => {
  const p = palettes[scheme];

  it.each(['low', 'moderate', 'high', 'unknown'] as const)('risk %s: fg on bg and onSolid on solid', (level) => {
    const c = p.risk[level];
    expect(contrastRatio(c.fg, c.bg)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(c.onSolid, c.solid)).toBeGreaterThanOrEqual(AA);
  });

  it.each(['online', 'offline', 'fault', 'syncing'] as const)('status %s chip', (s) => {
    expect(contrastRatio(p.status[s].fg, p.status[s].bg)).toBeGreaterThanOrEqual(AA);
  });

  it('body and muted text on background and surface', () => {
    for (const bg of [p.background, p.surface, p.surfaceMuted]) {
      expect(contrastRatio(p.text, bg)).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(p.textMuted, bg)).toBeGreaterThanOrEqual(AA);
    }
  });

  it('primary button text', () => {
    expect(contrastRatio(p.onPrimary, p.primary)).toBeGreaterThanOrEqual(AA);
  });

  it('links and side-menu account actions on white and peach', () => {
    for (const bg of [p.background, p.surface, p.paper]) {
      expect(contrastRatio(p.link, bg)).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(p.info, p.surface)).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(p.danger, p.surface)).toBeGreaterThanOrEqual(AA);
    }
  });

  it('text on the orange header band and large accent text (≥ 3:1 for 24sp bold)', () => {
    expect(contrastRatio(p.onBrand, p.brand)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(p.accent, p.background)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(p.accent, p.paper)).toBeGreaterThanOrEqual(3);
  });
});
