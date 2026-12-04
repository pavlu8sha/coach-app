// @ts-expect-error node:fs в тестах без типов node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const kit: string = readFileSync('src/ui/kit.css', 'utf8');
const styles: string = readFileSync('src/styles.css', 'utf8');
const tokens: string = readFileSync('src/ui/tokens.css', 'utf8');
const rule = (css: string, start: string) => css.split('\n').find(l => l.startsWith(start)) ?? '';

describe('радиусы через токены (#718, V1 R1/R2)', () => {
  it('значения токенов не менялись', () => {
    expect(tokens).toMatch(/--ks-radius: 12px;/);
    expect(tokens).toMatch(/--ks-radius-card: 14px;/);
  });

  it('R1: поля, плитки и плашки берут var(--ks-radius)', () => {
    for (const [css, sel] of [[kit, '.ks-tile {'], [kit, '.ks-callout {'], [kit, '.ks-steps2 li {'], [kit, '.ks-eq-total {'], [styles, '.consent {'], [styles, '.debt {']] as const) {
      const l = rule(css, sel);
      expect(l, sel).toContain('border-radius: var(--ks-radius);');
      expect(l, sel).not.toMatch(/border-radius: 12px/);
    }
  });

  it('R2: кнопки берут var(--ks-radius-card)', () => {
    for (const [css, sel] of [[kit, '.ks-btn {'], [styles, '.btn {']] as const) {
      const l = rule(css, sel);
      expect(l, sel).toContain('border-radius: var(--ks-radius-card);');
      expect(l, sel).not.toMatch(/border-radius: 14px/);
    }
  });

  it('намеренно оставленные литералы не тронуты (R3/R4 и другие роли)', () => {
    expect(rule(kit, '.ks-switch {')).toContain('border-radius: 13px');
    expect(rule(kit, '.ks-stepper button {')).toContain('border-radius: 12px');
    expect(rule(kit, '.ks-ico {')).toContain('border-radius: 12px');
    expect(rule(kit, '.ks-photo {')).toContain('border-radius: 14px');
    expect(rule(kit, '.ks-nums div {')).toContain('border-radius: 14px');
    expect(rule(kit, '.ks-more-menu {')).toContain('border-radius: 14px');
    expect(rule(styles, '.role-icon {')).toContain('border-radius: 14px');
  });
});
