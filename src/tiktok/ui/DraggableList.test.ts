import { shiftFor, targetIndex } from './DraggableList';

// 3 item cao 100, 50, 100, cách nhau 10
const layouts = [
  { y: 0, h: 100 },
  { y: 110, h: 50 },
  { y: 170, h: 100 },
];

describe('targetIndex', () => {
  it('chưa qua tâm item bên cạnh → giữ nguyên', () => {
    expect(targetIndex(layouts, 0, 30)).toBe(0);
  });
  it('kéo xuống qua tâm item kế → đổi chỗ', () => {
    expect(targetIndex(layouts, 0, 90)).toBe(1);
    expect(targetIndex(layouts, 0, 180)).toBe(2);
  });
  it('kéo lên qua tâm item trên', () => {
    expect(targetIndex(layouts, 2, -50)).toBe(2);
    expect(targetIndex(layouts, 2, -90)).toBe(1);
    expect(targetIndex(layouts, 2, -200)).toBe(0);
  });
});

describe('shiftFor', () => {
  it('kéo 0 → 2: item 1, 2 dịch lên', () => {
    expect([1, 2].map((k) => shiftFor(k, 0, 2, 110))).toEqual([-110, -110]);
  });
  it('kéo 2 → 0: item 0, 1 dịch xuống', () => {
    expect([0, 1].map((k) => shiftFor(k, 2, 0, 110))).toEqual([110, 110]);
  });
  it('item ngoài khoảng không dịch', () => {
    expect(shiftFor(2, 0, 1, 110)).toBe(0);
  });
});
