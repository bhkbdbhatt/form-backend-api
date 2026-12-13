// Minimal in-memory D1Database fake for tests.
//
// Implements exactly the SQL statements src/ issues today, matching on the
// statement text after whitespace normalization. An unknown statement throws,
// so production SQL drift fails loudly here instead of silently passing.
// Each run()/first()/all() executes synchronously, which models D1's
// per-statement atomicity under interleaved async callers.

export interface FormRow {
  id: string;
  api_key: string;
  plan: string;
  monthly_limit: number;
  email_to: string | null;
  email_from: string | null;
  resend_api_key: string | null;
  sendgrid_api_key: string | null;
  webhook_url: string | null;
  created_at: number;
}

export interface SubmissionRow {
  id: string;
  form_id: string;
  data: string;
  ip: string | null;
  user_agent: string | null;
  created_at: number;
}

interface UsageRow {
  form_id: string;
  month: string;
  count: number;
}

const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();

export class FakeD1 {
  /** Test hook: next submissions INSERT throws (and clears the flag). */
  failNextSubmissionInsert = false;
  /** Test hook: next usage UPDATE throws (and clears the flag). */
  failNextUsageUpdate = false;
  forms = new Map<string, FormRow>();
  submissions = new Map<string, SubmissionRow>();
  usage = new Map<string, UsageRow>();

  asD1(): D1Database {
    return this as unknown as D1Database;
  }

  seedForm(overrides: Partial<FormRow> = {}): FormRow {
    const row: FormRow = {
      id: 'test-form',
      api_key: 'secret-key',
      plan: 'free',
      monthly_limit: 100,
      email_to: null,
      email_from: null,
      resend_api_key: null,
      sendgrid_api_key: null,
      webhook_url: null,
      created_at: 1730000000,
      ...overrides,
    };
    this.forms.set(row.id, row);
    return row;
  }

  seedSubmission(overrides: Partial<SubmissionRow> = {}): SubmissionRow {
    const row: SubmissionRow = {
      id: `sub-${this.submissions.size}`,
      form_id: 'test-form',
      data: JSON.stringify({ email: 'a@example.com' }),
      ip: null,
      user_agent: 'test-agent',
      created_at: 1730000000 + this.submissions.size,
      ...overrides,
    };
    this.submissions.set(row.id, row);
    return row;
  }

  usageCount(formId: string, month: string): number {
    return this.usage.get(`${formId}|${month}`)?.count ?? 0;
  }

  prepare(query: string) {
    const sql = normalize(query);
    let args: unknown[] = [];
    const db = this;

    const stmt = {
      bind(...next: unknown[]) {
        args = next;
        return stmt;
      },
      async first<T = unknown>(): Promise<T | null> {
        const { row } = db.execute(sql, args);
        return (row ?? null) as T | null;
      },
      async all<T = unknown>() {
        const { rows } = db.execute(sql, args);
        return { results: rows as T[], success: true, meta: { changes: 0 } };
      },
      async run() {
        const { changes } = db.execute(sql, args);
        return { success: true, meta: { changes, last_row_id: 0 } };
      },
    };
    return stmt;
  }

  private execute(
    sql: string,
    args: unknown[],
  ): { row?: Record<string, unknown>; rows: Record<string, unknown>[]; changes: number } {
    const none = { rows: [], changes: 0 };

    if (sql.startsWith('SELECT ') && sql.includes('FROM forms WHERE id = ?')) {
      const row = this.forms.get(String(args[0]));
      return row ? { row: { ...row } as Record<string, unknown>, rows: [], changes: 0 } : none;
    }

    if (
      sql === 'INSERT INTO forms (id, api_key, plan, monthly_limit) VALUES (?, ?, ?, ?)' ||
      sql ===
        'INSERT OR IGNORE INTO forms (id, api_key, plan, monthly_limit) VALUES (?, ?, ?, ?)'
    ) {
      const [id, apiKey, plan, monthlyLimit] = args as [string, string, string, number];
      if (this.forms.has(id)) {
        if (sql.startsWith('INSERT OR IGNORE')) return { rows: [], changes: 0 };
        throw new Error('UNIQUE constraint failed: forms.id');
      }
      this.forms.set(id, {
        id,
        api_key: apiKey,
        plan,
        monthly_limit: monthlyLimit,
        email_to: null,
        email_from: null,
        resend_api_key: null,
        sendgrid_api_key: null,
        webhook_url: null,
        created_at: 1730000000,
      });
      return { rows: [], changes: 1 };
    }

    if (sql === 'UPDATE forms SET api_key = ? WHERE id = ?') {
      const row = this.forms.get(String(args[1]));
      if (!row) return none;
      row.api_key = String(args[0]);
      return { rows: [], changes: 1 };
    }

    if (
      sql ===
      'INSERT INTO submissions (id, form_id, data, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ) {
      const [id, formId, data, ip, userAgent, createdAt] = args as [
        string,
        string,
        string,
        string | null,
        string | null,
        number,
      ];
      if (this.failNextSubmissionInsert) {
        this.failNextSubmissionInsert = false;
        throw new Error('injected submissions insert failure');
      }
      if (this.failNextSubmissionInsert) {
        this.failNextSubmissionInsert = false;
        throw new Error('injected submissions insert failure');
      }
      if (this.submissions.has(id)) {
        throw new Error('UNIQUE constraint failed: submissions.id');
      }
      this.submissions.set(id, {
        id,
        form_id: formId,
        data,
        ip,
        user_agent: userAgent,
        created_at: createdAt,
      });
      return { rows: [], changes: 1 };
    }

    if (sql === 'DELETE FROM submissions WHERE id = ?') {
      return { rows: [], changes: this.submissions.delete(String(args[0])) ? 1 : 0 };
    }

    if (sql === 'SELECT COUNT(*) as count FROM submissions WHERE form_id = ?') {
      const count = [...this.submissions.values()].filter((s) => s.form_id === args[0]).length;
      return { row: { count }, rows: [], changes: 0 };
    }

    if (
      sql.startsWith('SELECT id, form_id, data, ip, user_agent, created_at FROM submissions')
    ) {
      let rows = [...this.submissions.values()].filter((s) => s.form_id === args[0]);
      const byId = sql.includes('AND id = ?');
      if (byId) rows = rows.filter((s) => s.id === args[1]);
      rows.sort((a, b) => {
        if (b.created_at !== a.created_at) return b.created_at - a.created_at;
        return sql.includes('id DESC') ? String(b.id).localeCompare(String(a.id)) : 0;
      });
      if (!byId) {
        const [limit, offset] = args.slice(1) as [number, number];
        rows = rows.slice(offset, offset + limit);
      }
      return {
        rows: rows.map((r) => ({ ...r }) as Record<string, unknown>),
        row: rows[0] ? ({ ...rows[0] } as Record<string, unknown>) : undefined,
        changes: 0,
      };
    }

    if (
      sql ===
      'UPDATE usage SET count = count + 1 WHERE form_id = ? AND month = ? AND count < ?'
    ) {
      if (this.failNextUsageUpdate) {
        this.failNextUsageUpdate = false;
        throw new Error('injected usage update failure');
      }
      if (this.failNextUsageUpdate) {
        this.failNextUsageUpdate = false;
        throw new Error('injected usage update failure');
      }
      const row = this.usage.get(`${args[0]}|${args[1]}`);
      if (!row || row.count >= Number(args[2])) return none;
      row.count += 1;
      return { rows: [], changes: 1 };
    }

    if (
      sql ===
      'UPDATE usage SET count = count - 1 WHERE form_id = ? AND month = ? AND count > 0'
    ) {
      const row = this.usage.get(`${args[0]}|${args[1]}`);
      if (!row || row.count <= 0) return none;
      row.count -= 1;
      return { rows: [], changes: 1 };
    }

    if (sql === 'INSERT OR IGNORE INTO usage (form_id, month, count) VALUES (?, ?, 1)') {
      const key = `${args[0]}|${args[1]}`;
      if (this.usage.has(key)) return { rows: [], changes: 0 };
      this.usage.set(key, { form_id: String(args[0]), month: String(args[1]), count: 1 });
      return { rows: [], changes: 1 };
    }

    if (sql === 'SELECT count FROM usage WHERE form_id = ? AND month = ?') {
      const row = this.usage.get(`${args[0]}|${args[1]}`);
      return row ? { row: { count: row.count }, rows: [], changes: 0 } : none;
    }

    throw new Error(`FakeD1: unsupported SQL: ${sql}`);
  }
}
