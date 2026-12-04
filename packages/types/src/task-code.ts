/** Normalize dotted task codes while preserving the raw code in external_ref. */
export function normalizeOrmTaskCode(rawCode: string): string {
  if (!rawCode) throw new Error('normalizeOrmTaskCode: empty code');
  const normalized = rawCode.replace(/[^A-Za-z0-9_-]/g, '_');
  if (!/^[A-Za-z][A-Za-z0-9_-]{1,63}$/.test(normalized)) throw new Error(`normalizeOrmTaskCode: cannot normalize ${JSON.stringify(rawCode)}`);
  return normalized;
}
