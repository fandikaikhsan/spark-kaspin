export const SALES_REPORT_ACCEPT = ".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function salesReportFormat(filename: string) {
  const extension = /\.(csv|xls|xlsx)$/i.exec(filename)?.[1].toLowerCase();
  return extension === "csv" || extension === "xls" || extension === "xlsx" ? extension : null;
}
