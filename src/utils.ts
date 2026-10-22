export function getMonthKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function getClientInfo(req: Request): { ip?: string; userAgent?: string } {
  const ip = req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For') || undefined;
  const userAgent = req.headers.get('User-Agent') || undefined;
  return { ip, userAgent };
}
