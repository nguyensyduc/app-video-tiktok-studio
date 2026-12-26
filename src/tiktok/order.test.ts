import { displayOrder } from './order';

describe('displayOrder (thứ tự làm mới tất cả = thứ tự trên màn hình)', () => {
  const acc = (id: string, proxyId?: string) => ({ id, proxyId });

  it('thêm 1, 2, 3, 4 (mỗi tài khoản một proxy) rồi kéo nhóm 4 lên đầu → 4, 1, 2, 3', () => {
    const accounts = [acc('1', 'p1'), acc('2', 'p2'), acc('3', 'p3'), acc('4', 'p4')];
    const proxies = [{ id: 'p4' }, { id: 'p1' }, { id: 'p2' }, { id: 'p3' }];
    expect(displayOrder(accounts, proxies).map((a) => a.id)).toEqual(['4', '1', '2', '3']);
  });

  it('nhiều tài khoản chung proxy: theo nhóm, trong nhóm theo thứ tự thêm; không proxy / proxy đã xoá ở cuối', () => {
    const accounts = [acc('a', 'p1'), acc('b'), acc('c', 'p2'), acc('d', 'p1'), acc('e', 'gone')];
    const proxies = [{ id: 'p2' }, { id: 'p1' }];
    expect(displayOrder(accounts, proxies).map((a) => a.id)).toEqual(['c', 'a', 'd', 'b', 'e']);
  });
});
