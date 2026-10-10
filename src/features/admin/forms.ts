import { z } from 'zod';

/**
 * Form helpers. Numeric inputs are kept as strings while typing (so "3." or "-"
 * are allowed mid-edit) and validated/converted on submit.
 */
export const numberString = (opts: { min?: number; max?: number; integer?: boolean; optional?: boolean } = {}) =>
  z
    .string()
    .trim()
    .superRefine((v, ctx) => {
      if (v === '') {
        if (!opts.optional) ctx.addIssue({ code: 'custom', message: 'Required' });
        return;
      }
      const n = Number(v);
      if (!Number.isFinite(n)) return ctx.addIssue({ code: 'custom', message: 'Enter a number' });
      if (opts.integer && !Number.isInteger(n)) ctx.addIssue({ code: 'custom', message: 'Enter a whole number' });
      if (opts.min !== undefined && n < opts.min)
        ctx.addIssue({ code: 'custom', message: `Must be at least ${opts.min}` });
      if (opts.max !== undefined && n > opts.max)
        ctx.addIssue({ code: 'custom', message: `Must be at most ${opts.max}` });
    });

export const toNumber = (v: string) => Number(v.trim());
export const toNullableNumber = (v: string) => (v.trim() === '' ? null : Number(v.trim()));
export const fromNumber = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

/** Optional serial key id printed on an ESP32 node (checked over Bluetooth). */
export const serialIdField = z.string().trim().max(64, 'At most 64 characters');
export const toNullableText = (v: string) => (v.trim() === '' ? null : v.trim());

export const PH_MOBILE = /^(\+63|0)9\d{9}$/;
export const USERNAME = /^[a-zA-Z0-9_.-]{3,40}$/;

/** Paper's farm-size classes by chick count. */
export function suggestClassification(chicks: number): 'backyard' | 'small' | 'medium' {
  if (chicks <= 500) return 'backyard';
  if (chicks <= 5000) return 'small';
  return 'medium';
}
