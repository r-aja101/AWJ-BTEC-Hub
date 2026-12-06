/** Remove PostgreSQL-invalid NULs and hidden C0/C1 control characters, preserving line breaks and tabs. */
export function cleanUserText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
}
