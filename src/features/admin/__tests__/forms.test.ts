import { serialIdField, toNullableText } from '../forms';

describe('serial key id field', () => {
  it('accepts the printed serial', () => {
    expect(serialIdField.parse('MANOKTEK-ESP32-001')).toBe('MANOKTEK-ESP32-001');
  });

  it('trims spaces', () => {
    expect(serialIdField.parse('  MANOKTEK-ESP32-001 ')).toBe('MANOKTEK-ESP32-001');
  });

  it('rejects more than 64 characters', () => {
    expect(serialIdField.safeParse('A'.repeat(65)).success).toBe(false);
  });

  it('an empty value is saved as null', () => {
    expect(toNullableText('  ')).toBeNull();
    expect(toNullableText(' X1 ')).toBe('X1');
  });
});
