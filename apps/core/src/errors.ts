/** Erro de regra de negócio: vira `status {reason, message?}` na resposta. */
export class RuleError extends Error {
  constructor(
    readonly status: 403 | 404 | 409 | 422 | 503,
    readonly reason: string,
    readonly detail?: string,
  ) {
    super(reason);
  }
}

/** Código de violação de unicidade do Postgres (drizzle embrulha o erro do driver em `cause`). */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  for (let e: any = err; e; e = e.cause) {
    if (e.code === '23505' && (!constraint || e.constraint_name === constraint)) return true;
  }
  return false;
}
