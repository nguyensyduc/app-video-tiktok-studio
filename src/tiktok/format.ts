/**
 * Định dạng số/ngày giống bản desktop (renderer/components/tiktok/format.ts, vi-VN).
 * Tự định dạng thay vì Intl: Hermes trên iOS không chắc hỗ trợ đủ tuỳ chọn (notation: 'compact'…).
 */

const SYMBOL: Record<string, string> = { USD: 'US$', VND: '₫', EUR: '€', GBP: '£', JPY: '¥', AUD: 'AU$', CAD: 'CA$' };

/** 1234567.5 → "1.234.567,5" (phần thập phân giữ nguyên chữ số truyền vào) */
function groupVi(fixed: string) {
  const [int, frac] = fixed.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return frac ? `${grouped},${frac}` : grouped;
}

/** `maxDigits` > 2 cho số rất nhỏ như RPM (vd. 0,0018 US$) */
export function money(n: number | null | undefined, currency = 'USD', maxDigits = 2) {
  if (n == null || !Number.isFinite(n)) return '—';
  let fixed = Math.abs(n).toFixed(Math.max(2, maxDigits));
  // Bỏ số 0 thừa nhưng giữ tối thiểu 2 chữ số thập phân
  while (/\.\d{3,}$/.test(fixed) && fixed.endsWith('0')) fixed = fixed.slice(0, -1);
  return `${n < 0 ? '-' : ''}${groupVi(fixed)} ${SYMBOL[currency] ?? currency}`;
}

/** 1234567 → "1,2 Tr" · 12345 → "12,3 N" · 950 → "950" */
export function compactNumber(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—';
  const UNITS: [number, string][] = [
    [1e3, 'N'],
    [1e6, 'Tr'],
    [1e9, 'T'],
  ];
  // Như Intl compact: chọn đơn vị theo số gốc; làm tròn chạm 1000 thì lên đơn vị kế (999 999 → "1 Tr")
  let i = -1;
  for (let k = UNITS.length - 1; k >= 0; k--) {
    if (Math.abs(n) >= UNITS[k][0]) {
      i = k;
      break;
    }
  }
  if (i < 0) return String(Math.round(n));
  // n*10/đơn vị thay vì toFixed: 3050 → 3,1 N (3.05.toFixed(1) cho "3.0" vì sai số dấu phẩy động)
  const tenths = (k: number) => Math.round((n * 10) / UNITS[k][0]) / 10;
  if (i < UNITS.length - 1 && Math.abs(tenths(i)) >= 1000) i++;
  return `${String(tenths(i)).replace('.', ',')} ${UNITS[i][1]}`;
}

export const fullNumber = (n: number) => groupVi(String(Math.round(n)));

/** Chỉ rút gọn (N / Tr / T) khi lớn hơn `limit`, còn lại hiện đủ: 9.876 → "9.876" · 10.000 → "10.000" · 12.345 → "12,3 N" */
export function countNumber(n: number | null | undefined, limit = 10_000) {
  if (n == null || !Number.isFinite(n)) return '—';
  return Math.abs(n) > limit ? compactNumber(n) : fullNumber(n);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' → 'DD/MM/YYYY' */
export const shortDate = (date: string) => {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
};

/** → "14:05 08/12/2026" */
export const dateTime = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};

export function ago(t: number | undefined, now = Date.now()) {
  if (!t) return 'chưa cập nhật';
  const m = Math.round((now - t) / 60_000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} giờ trước`;
  return dateTime(t);
}

/** 0.1065 → "10,7%" · 0.98 → "98%" · 0.004 → "0,4%" (một chữ số thập phân, bỏ ",0") */
export function percent(x: number | null | undefined) {
  if (x == null || !Number.isFinite(x)) return '—';
  // + 1e-9: 0.1065 * 1000 = 106.49999… trong dấu phẩy động
  const r = Math.round(x * 1000 + 1e-9) / 10;
  return `${String(r).replace('.', ',')}%`;
}

/** Giây → "15,3 giây" · "4 phút 12 giây" · "5 giờ 24 phút" */
export function duration(sec: number | null | undefined) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '—';
  if (sec < 60) return `${String(Math.round(sec * 10) / 10).replace('.', ',')} giây`;
  const s = Math.round(sec);
  if (s < 3600) return `${Math.floor(s / 60)} phút${s % 60 ? ` ${s % 60} giây` : ''}`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} giờ${m % 60 ? ` ${m % 60} phút` : ''}`;
}
