export function getMonthKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function getClientInfo(req: Request): { ip: string | null; userAgent: string | null } {
  const ip = req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For') || null;
  const userAgent = req.headers.get('User-Agent') || null;
  return { ip, userAgent };
}

export function jsonError(code: string, message: string, details?: unknown, status = 400) {
  return {
    body: {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
      },
    },
    status,
  } as const;
}

export function parsePagination(url: URL): { page: number; pageSize: number; offset: number } {
  const pageRaw = Number(url.searchParams.get('page') ?? '1');
  const pageSizeRaw = Number(url.searchParams.get('pageSize') ?? '20');
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1;
  const pageSize = Number.isFinite(pageSizeRaw) && pageSizeRaw > 0 ? Math.min(Math.floor(pageSizeRaw), 100) : 20;
  const offset = (page - 1) * pageSize;
  return { page, pageSize, offset };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
