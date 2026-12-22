export function encodeCsv(rows: readonly (readonly (string | number | boolean | null)[])[]) {
  return rows.map(row => row.map(value => {
    let text = value === null ? "" : String(value);
    if (/^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n") + "\r\n";
}

export function downloadCsv(name: string, rows: Parameters<typeof encodeCsv>[0]) {
  const url = URL.createObjectURL(new Blob([encodeCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
