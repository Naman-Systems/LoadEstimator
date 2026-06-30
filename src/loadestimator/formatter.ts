export interface TableRow {
  [key: string]: string | number;
}

function padRight(str: string, width: number): string {
  return str + ' '.repeat(Math.max(0, width - str.length));
}

function padLeft(str: string, width: number): string {
  return ' '.repeat(Math.max(0, width - str.length)) + str;
}

export function renderTable(rows: TableRow[], columns: Array<{ key: string; label: string; align?: 'left' | 'right' }>): string {
  const colWidths = columns.map(col => {
    const maxVal = rows.reduce((max, row) => {
      const val = String(row[col.key] ?? '');
      return Math.max(max, val.length);
    }, col.label.length);
    return maxVal;
  });

  const separator = '+' + colWidths.map(w => '-'.repeat(w + 2)).join('+') + '+';

  const header =
    '|' +
    columns
      .map((col, i) => ' ' + padRight(col.label, colWidths[i]) + ' ')
      .join('|') +
    '|';

  const dataRows = rows.map(
    row =>
      '|' +
      columns
        .map((col, i) => {
          const val = String(row[col.key] ?? '');
          const align = col.align ?? 'left';
          const cell = align === 'right' ? padLeft(val, colWidths[i]) : padRight(val, colWidths[i]);
          return ' ' + cell + ' ';
        })
        .join('|') +
      '|'
  );

  return [separator, header, separator, ...dataRows, separator].join('\n');
}

export function formatNum(n: number, decimals = 2): string {
  return n.toFixed(decimals);
}
