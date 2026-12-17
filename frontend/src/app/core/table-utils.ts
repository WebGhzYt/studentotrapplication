export interface PagedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface TableQuery<T> {
  search?: string;
  searchFields?: ((row: T) => string | number | null | undefined)[];
  predicates?: ((row: T) => boolean)[];
  sortKey?: keyof T | string;
  sortDir?: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export function applyTableQuery<T extends Record<string, any>>(rows: T[], q: TableQuery<T>): PagedResult<T> {
  let list = [...(rows || [])];

  if (q.predicates && q.predicates.length) {
    for (const pred of q.predicates) {
      list = list.filter(pred);
    }
  }

  const term = (q.search || '').trim().toLowerCase();
  if (term) {
    list = list.filter((row) => {
      if (q.searchFields && q.searchFields.length) {
        return q.searchFields.some((fn) => String(fn(row) ?? '').toLowerCase().includes(term));
      }
      return Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(term));
    });
  }

  if (q.sortKey) {
    const key = q.sortKey as string;
    const factor = q.sortDir === 'desc' ? -1 : 1;
    list.sort((a, b) => {
      const va = a?.[key];
      const vb = b?.[key];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return (va - vb) * factor;
      }
      return String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' }) * factor;
    });
  }

  const total = list.length;
  const pageSize = Math.max(1, q.pageSize || 10);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, q.page || 1), totalPages);
  const start = (safePage - 1) * pageSize;
  const items = list.slice(start, start + pageSize);

  return { items, total, page: safePage, pageSize, totalPages };
}

export function exportRowsToCsv(filename: string, rows: Record<string, any>[], columns?: string[]): void {
  if (!rows.length) return;
  const cols = columns && columns.length ? columns : Object.keys(rows[0]);
  const esc = (val: any) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = [
    cols.map(esc).join(','),
    ...rows.map((r) => cols.map((c) => esc(r[c])).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportRowsToExcel(
  filename: string,
  rows: Record<string, any>[],
  columns?: string[],
  headersMap?: Record<string, string>
): void {
  if (!rows.length) return;
  const cols = columns && columns.length ? columns : Object.keys(rows[0]);
  const xmlEsc = (val: any) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const headerCells = cols
    .map((c) => `<Cell><Data ss:Type="String">${xmlEsc(headersMap?.[c] || c)}</Data></Cell>`)
    .join('');

  const dataRows = rows
    .map((r) => {
      const cells = cols
        .map((c) => {
          const v = r?.[c];
          const isNum = typeof v === 'number' && !Number.isNaN(v);
          const type = isNum ? 'Number' : 'String';
          return `<Cell><Data ss:Type="${type}">${xmlEsc(v)}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cells}</Row>`;
    })
    .join('');

  const workbook = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Applications">
  <Table>
   <Row>${headerCells}</Row>
   ${dataRows}
  </Table>
 </Worksheet>
</Workbook>`;

  const safeName = filename.endsWith('.xls') ? filename : filename.replace(/\.(csv|xlsx)$/i, '') + '.xls';
  const blob = new Blob([workbook], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.click();
  URL.revokeObjectURL(url);
}
