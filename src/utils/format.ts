import { ColumnDisplayConfig, FieldOption, GenericRecord } from '../types';

export function extractText(val: any): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? '是' : '否';
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (item === null || item === undefined) return '';
        if (typeof item === 'string' || typeof item === 'number') return String(item);
        if (typeof item === 'object') {
          if (typeof item.text === 'string') return item.text;
          if (typeof item.name === 'string') return item.name;
          if (typeof item.value === 'string') return item.value;
          if (Array.isArray(item.text_arr)) return item.text_arr.join(', ');
        }
        return '';
      })
      .filter(Boolean)
      .join(', ');
  }
  if (typeof val === 'object') {
    if (typeof val.text === 'string') return val.text;
    if (typeof val.name === 'string') return val.name;
    if (Array.isArray(val.users)) {
      return val.users.map((u: any) => u?.name || u?.enName || '').filter(Boolean).join(', ');
    }
    if (Array.isArray(val.value)) return extractText(val.value);
    if (typeof val.value === 'string' || typeof val.value === 'number') return String(val.value);
  }
  return '';
}

export function extractRecordIds(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) {
    const ids: string[] = [];
    for (const item of val) {
      if (typeof item === 'string') {
        ids.push(item);
      } else if (item && typeof item === 'object') {
        if (Array.isArray(item.recordIds)) ids.push(...item.recordIds);
        if (Array.isArray(item.record_ids)) ids.push(...item.record_ids);
      }
    }
    return Array.from(new Set(ids.filter(Boolean)));
  }
  if (typeof val === 'object') {
    if (Array.isArray(val.recordIds)) return val.recordIds.filter(Boolean);
    if (Array.isArray(val.record_ids)) return val.record_ids.filter(Boolean);
  }
  return [];
}

export function formatShortDate(val: any): string {
  if (!val) return '';
  let ts: number | null = null;
  if (typeof val === 'number') {
    ts = val > 1e12 ? val : val * 1000;
  } else if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    ts = n > 1e12 ? n : n * 1000;
  } else if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) ts = parsed;
    else return val;
  }
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const yy = String(d.getFullYear()).slice(-2);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${yy}/${m}/${day}`;
}

export function formatFieldValue(field: FieldOption | undefined, val: any): string {
  if (val === null || val === undefined || val === '') return '';
  if (!field) return extractText(val);

  // DateTime (5), CreatedTime (1001), ModifiedTime (1002)
  if (field.type === 5 || field.type === 1001 || field.type === 1002) {
    return formatShortDate(val);
  }

  // Checkbox (7)
  if (field.type === 7) {
    return val ? '是' : '否';
  }

  // SingleSelect (3) / MultiSelect (4)
  if (field.type === 3 || field.type === 4) {
    const options = field.options || field.property?.options || [];
    const mapSingle = (v: any): string => {
      if (typeof v === 'object' && v !== null) {
        if (typeof v.text === 'string') return v.text;
        if (typeof v.name === 'string') return v.name;
        if (typeof v.id === 'string') {
          const hit = options.find((o: any) => o.id === v.id);
          return hit ? hit.name : v.id;
        }
      }
      if (typeof v === 'string') {
        const hit = options.find((o: any) => o.id === v || o.name === v);
        return hit ? hit.name : v;
      }
      return String(v);
    };
    if (Array.isArray(val)) return val.map(mapSingle).filter(Boolean).join(', ');
    return mapSingle(val);
  }

  // User (11), CreatedUser (1003), ModifiedUser (1004)
  if (field.type === 11 || field.type === 1003 || field.type === 1004) {
    const arr = Array.isArray(val) ? val : val?.users || [val];
    return arr
      .map((u: any) => (typeof u === 'object' && u ? u.name || u.enName || u.id || '' : String(u || '')))
      .filter(Boolean)
      .join(', ');
  }

  // Formula (20) or Lookup (19) may contain timestamp or options
  if (field.type === 19 || field.type === 20) {
    const dataType = field.property?.dataType?.type;
    if (dataType === 5) return formatShortDate(val);
  }

  return extractText(val);
}

export function toInputDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateToMs(dateStr: string): number | null {
  if (!dateStr) return null;
  const parts = dateStr.split(/[-/]/).map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
}

export function getColumnLabel(col: ColumnDisplayConfig, fieldMap: Map<string, FieldOption>): string {
  if (col.alias && col.alias.trim()) return col.alias.trim();
  return fieldMap.get(col.fieldId)?.name || col.fieldId;
}

export function exportRecordsToCsv(
  title: string,
  records: GenericRecord[],
  columns: ColumnDisplayConfig[],
  fieldMap: Map<string, FieldOption>
) {
  const headers = columns.map((c) => getColumnLabel(c, fieldMap));
  const escape = (s: string | number) => {
    const str = String(s ?? '');
    if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const rows = records.map((rec) =>
    columns.map((c) => escape(rec.displayMap[c.fieldId] || '')).join(',')
  );
  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title || '数据导出'}_${toInputDate(new Date())}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function getBadgeColorClass(val: string): string {
  if (!val) return 'badge badge-d';
  let hash = 0;
  for (let i = 0; i < val.length; i += 1) {
    hash = (hash * 31 + val.charCodeAt(i)) % 6;
  }
  const classes = ['badge-a', 'badge-b', 'badge-c', 'badge-d', 'badge-e', 'badge-f'];
  return `badge ${classes[Math.abs(hash) % classes.length]}`;
}
