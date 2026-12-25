import { compactNumber, countNumber } from './format';

describe('countNumber (lượt xem màn chi tiết video)', () => {
  it('≤ 10.000 → hiện đủ; lớn hơn → rút gọn như compactNumber', () => {
    expect(countNumber(990)).toBe('990');
    expect(countNumber(1727)).toBe('1.727');
    expect(countNumber(10_000)).toBe('10.000');
    expect(countNumber(10_001)).toBe('10 N');
    expect(countNumber(12_345)).toBe('12,3 N');
    expect(countNumber(2_345_678)).toBe(compactNumber(2_345_678));
    expect(countNumber(2_345_678)).toBe('2,3 Tr');
  });

  it('chưa có số → "—"', () => {
    expect(countNumber(undefined)).toBe('—');
    expect(countNumber(null)).toBe('—');
  });
});
