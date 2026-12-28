export type Maintenance = {
  forklift: string;
  serviced_on: string;
  content: string;
  remark: string;
};

export function serviceDay(now = new Date(), offset = 0) {
  const local = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
  const two = (n: number) => String(n).padStart(2, '0');
  return [local.getFullYear(), two(local.getMonth()+1), two(local.getDate())].join('-');
}

export function formatDay(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0,4), digits.slice(4,6), digits.slice(6)].filter(Boolean).join('-');
}

export function validateRecord(data: Maintenance) {
  if (!data.forklift.trim() || data.forklift.length > 48) return '请填写叉车编号，最多 48 个字。';
  const day = data.serviced_on;
  const date = new Date(day + 'T00:00:00Z');
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0,10) !== day) return '请填写有效的保养日期，格式为年-月-日。';
  if (!data.content.trim() || data.content.length > 1200) return '请填写保养内容，最多 1200 个字。';
  if (data.remark.length > 500) return '备注最多 500 个字。';
  return '';
}
