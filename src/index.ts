import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import type { ApiErrorBody, Env, Form, Submission, SubmissionRow } from './types';
import { getMonthKey, generateId, getClientInfo, isPlainObject, isValidFormId, parsePagination, MAX_BODY_BYTES, MAX_TOP_LEVEL_KEYS, hashApiKey, verifyApiKey, isHashedApiKey } from './utils';
import { tryIncrementUsage, decrementUsage, sendEmailNotification, sendWebhook } from './services';

type AppEnv = { Bindings: Env; Variables: { form: Form } };
type AppContext = Context<AppEnv>;
type HttpStatus = 400 | 401 | 404 | 413 | 422 | 429 | 500;

// Explicit form columns (Task 8): never SELECT * — secrets are only fetched
// where the query actually needs them.
const FORM_COLUMNS =
  'id, api_key, plan, monthly_limit, email_to, email_from, resend_api_key, sendgrid_api_key, webhook_url, created_at';
const app = new Hono<AppEnv>();

// CORS: public POST submissions are any-origin by design (static sites embed
// them). Authenticated reads are restricted to ALLOWED_ORIGINS (comma-separated
// env var), including GET preflights.
app.use(
  '/*',
  cors({
    origin: (origin, c) => {
      const requestedMethod = c.req.header('Access-Control-Request-Method');
      const isRead = c.req.method === 'GET' || requestedMethod === 'GET';
      if (!isRead) return '*';
      const allowed = (c.env.ALLOWED_ORIGINS ?? '')
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);
      return allowed.includes(origin) ? origin : '';
    },
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  }),
);

function errorResponse(c: AppContext, code: string, message: string, status: HttpStatus, details?: unknown) {
  const payload: ApiErrorBody = {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
  };
  return c.json(payload, status);
}

function toSubmission(row: SubmissionRow): Submission {
  let data: unknown = null;
  try {
    data = JSON.parse(row.data);
  } catch {
    data = null;
  }
  return {
    id: row.id,
    form_id: row.form_id,
    data,
    ip: row.ip ?? null,
    user_agent: row.user_agent ?? null,
    created_at: row.created_at,
  };
}

app.get('/', (c) => {
  return c.json({
    name: 'form-backend-api',
    status: 'ok',
    docs: {
      submit: 'POST /forms/:formId/submissions',
      listSubmissions: 'GET /forms/:formId/submissions',
      getSubmission: 'GET /forms/:formId/submissions/:submissionId',
    },
    // Backward-compatible aliases kept for existing clients.
    aliases: {
      legacySubmit: 'POST /form/:form_id',
      legacyList: 'GET /form/:form_id/submissions',
      legacyGet: 'GET /form/:form_id/submissions/:id',
    },
  });
});

app.get('/docs', (c) => {
  return c.json({
    name: 'form-backend-api',
    version: '1.0.0',
    authentication: {
      type: 'bearer',
      header: 'Authorization: Bearer <api_key>',
      requiredFor: ['GET /forms/:formId/submissions', 'GET /forms/:formId/submissions/:submissionId'],
    },
    endpoints: [
      {
        method: 'POST',
        path: '/forms/:formId/submissions',
        description: 'Create a submission for a form. Public endpoint; formId acts as the write key.',
        body: 'Any JSON object',
        success: { status: 201, body: '{ success: true, submission: { id, form_id, created_at } }' },
      },
      {
        method: 'GET',
        path: '/forms/:formId/submissions',
        description: 'List submissions (paginated).',
        auth: true,
        query: { page: 'number (default 1)', pageSize: 'number (default 20, max 100)' },
      },
      {
        method: 'GET',
        path: '/forms/:formId/submissions/:submissionId',
        description: 'Get a single submission.',
        auth: true,
      },
    ],
    errors: {
      format: '{ "error": { "code": string, "message": string, "details"?: unknown } }',
      codes: ['BAD_REQUEST', 'UNAUTHORIZED', 'NOT_FOUND', 'VALIDATION_ERROR', 'PAYLOAD_TOO_LARGE', 'TOO_MANY_REQUESTS', 'INTERNAL_ERROR'],
    },
  });
});

async function getOrCreateForm(db: D1Database, formId: string): Promise<Form | null> {
  let form = await db.prepare(`SELECT ${FORM_COLUMNS} FROM forms WHERE id = ?`).bind(formId).first<Form>();
  if (form) return form;

  // MVP convenience: auto-create form on first submission.
  // In production, forms should be provisioned via an admin flow.
  // INSERT OR IGNORE makes concurrent first submissions race-safe: the loser
  // ignores the conflict and re-selects the winner's row below.
  const apiKey = generateId();
  await db
    .prepare('INSERT OR IGNORE INTO forms (id, api_key, plan, monthly_limit) VALUES (?, ?, ?, ?)')
    .bind(formId, await hashApiKey(apiKey), 'free', 100)
    .run();

  form = await db.prepare(`SELECT ${FORM_COLUMNS} FROM forms WHERE id = ?`).bind(formId).first<Form>();
  return form ?? null;
}

async function handleCreateSubmission(c: AppContext, formId: string) {
  const db = c.env.DB;

  // Validate everything before any write: an invalid formId or body must
  // never provision a form row.
  if (!isValidFormId(formId)) {
    return errorResponse(c, 'BAD_REQUEST', 'Invalid form id', 400, {
      expected: '1-128 chars, no whitespace/control chars, no / or \\',
      receivedLength: formId.length,
    });
  }

  // Read raw text first so the byte ceiling is enforced on the wire size,
  // before parsing or provisioning anything.
  const rawBody = await c.req.text();
  const bodyBytes = new TextEncoder().encode(rawBody).length;
  if (bodyBytes > MAX_BODY_BYTES) {
    return errorResponse(c, 'PAYLOAD_TOO_LARGE', 'Request body exceeds size limit', 413, {
      maxBytes: MAX_BODY_BYTES,
      receivedBytes: bodyBytes,
    });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return errorResponse(c, 'BAD_REQUEST', 'Request body must be valid JSON', 400);
  }

  if (!isPlainObject(body)) {
    return errorResponse(c, 'VALIDATION_ERROR', 'Submission body must be a JSON object', 422, {
      expected: 'object',
      received: Array.isArray(body) ? 'array' : body === null ? 'null' : typeof body,
    });
  }

  const keyCount = Object.keys(body).length;
  if (keyCount > MAX_TOP_LEVEL_KEYS) {
    return errorResponse(c, 'VALIDATION_ERROR', 'Submission has too many top-level keys', 422, {
      maxKeys: MAX_TOP_LEVEL_KEYS,
      receivedKeys: keyCount,
    });
  }

  const form = await getOrCreateForm(db, formId);

  if (!form) {
    return errorResponse(c, 'NOT_FOUND', 'Form not found', 404);
  }

  const submissionId = generateId();
  const { ip, userAgent } = getClientInfo(c.req.raw);
  const createdAt = Math.floor(Date.now() / 1000);

  // Claim quota first: a counted submission is always stored, and an
  // over-limit request never writes a row that later needs deleting.
  const monthKey = getMonthKey();
  let allowed = false;
  try {
    allowed = await tryIncrementUsage(db, formId, form.monthly_limit, monthKey);
  } catch (e) {
    console.error('Usage check failed:', e);
    return errorResponse(c, 'INTERNAL_ERROR', 'Failed to record usage', 500);
  }

  if (!allowed) {
    return errorResponse(c, 'TOO_MANY_REQUESTS', 'Monthly submission limit reached', 429, {
      limit: form.monthly_limit,
      month: monthKey,
    });
  }

  try {
    await db
      .prepare('INSERT INTO submissions (id, form_id, data, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(submissionId, formId, JSON.stringify(body), ip, userAgent, createdAt)
      .run();
  } catch (e) {
    console.error('Failed to store submission:', e);
    await decrementUsage(db, formId, monthKey).catch((err) =>
      console.error('Failed to roll back usage count:', err),
    );
    return errorResponse(c, 'INTERNAL_ERROR', 'Failed to store submission', 500);
  }

  // Notifications are best-effort and off the response path (Task 7): email
  // and webhook run concurrently, each failure is logged, and the 201 never
  // waits on a third party. In tests (no executionCtx) we await settlement so
  // fetch mocks are observable after the response.
  const notifications: Promise<unknown>[] = [];
  const hasEmailConfig = !!(form.email_to && (form.resend_api_key || form.sendgrid_api_key || c.env.RESEND_API_KEY || c.env.SENDGRID_API_KEY));
  if (hasEmailConfig) {
    notifications.push(
      sendEmailNotification(form, body, c.env).catch((e) =>
        console.error('Email notification failed:', e),
      ),
    );
  }
  if (form.webhook_url) {
    notifications.push(
      sendWebhook(form.webhook_url, {
        form_id: formId,
        submission_id: submissionId,
        data: body,
        created_at: createdAt,
      }).catch((e) => console.error('Webhook failed:', e)),
    );
  }
  if (notifications.length > 0) {
    const settled = Promise.allSettled(notifications);
    let executionCtx: { waitUntil: (promise: Promise<unknown>) => void } | null = null;
    try {
      executionCtx = c.executionCtx;
    } catch {
      executionCtx = null;
    }
    if (executionCtx) {
      executionCtx.waitUntil(settled);
    } else {
      await settled;
    }
  }

  return c.json(
    {
      success: true,
      submission: {
        id: submissionId,
        form_id: formId,
        created_at: createdAt,
      },
      // Backward-compatible top-level fields
      id: submissionId,
      message: 'Submission received',
    },
    201
  );
}

// Preferred endpoint (resource-oriented)
app.post('/forms/:formId/submissions', async (c) => {
  return handleCreateSubmission(c, c.req.param('formId'));
});

// Legacy endpoint (backward compatible)
app.post('/form/:form_id', async (c) => {
  return handleCreateSubmission(c, c.req.param('form_id'));
});

// Auth middleware for reads
const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return errorResponse(c, 'UNAUTHORIZED', 'Missing or invalid Authorization header', 401);
  }

  const apiKey = authHeader.substring(7).trim();
  if (!apiKey) {
    return errorResponse(c, 'UNAUTHORIZED', 'Missing API key', 401);
  }

  const formId = c.req.param('formId') ?? c.req.param('form_id');
  if (!formId) {
    return errorResponse(c, 'BAD_REQUEST', 'Missing form id', 400);
  }

  const db = c.env.DB;
  const form = await db.prepare(`SELECT ${FORM_COLUMNS} FROM forms WHERE id = ?`).bind(formId).first<Form>();

  const valid = form ? await verifyApiKey(apiKey, form.api_key) : false;
  if (!form || !valid) {
    // Avoid leaking whether the form exists.
    return errorResponse(c, 'UNAUTHORIZED', 'Invalid credentials', 401);
  }

  // Lazy migration: a legacy plaintext key that just verified is re-stored
  // hashed. Failure is logged but never locks the caller out.
  if (!isHashedApiKey(form.api_key)) {
    form.api_key = await hashApiKey(apiKey);
    await db
      .prepare('UPDATE forms SET api_key = ? WHERE id = ?')
      .bind(form.api_key, form.id)
      .run()
      .catch((err) => console.error('Failed to migrate api_key to hash:', err));
  }

  c.set('form', form);
  await next();
};

async function handleListSubmissions(c: AppContext) {
  const formId = c.get('form').id;
  const db = c.env.DB;
  const url = new URL(c.req.url);
  const { page, pageSize, offset } = parsePagination(url);

  const totalRow = await db
    .prepare('SELECT COUNT(*) as count FROM submissions WHERE form_id = ?')
    .bind(formId)
    .first<{ count: number }>();
  const totalItems = Number(totalRow?.count ?? 0);
  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize);

  const { results } = await db
    .prepare(
      'SELECT id, form_id, data, ip, user_agent, created_at FROM submissions WHERE form_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?'
    )
    .bind(formId, pageSize, offset)
    .all<SubmissionRow>();

  const submissions = (results ?? []).map(toSubmission);

  return c.json({
    submissions,
    pagination: {
      page,
      pageSize,
      totalItems,
      totalPages,
    },
  });
}

async function handleGetSubmission(c: AppContext, submissionId: string) {
  const formId = c.get('form').id;
  const db = c.env.DB;

  const submissionRow = await db
    .prepare('SELECT id, form_id, data, ip, user_agent, created_at FROM submissions WHERE form_id = ? AND id = ?')
    .bind(formId, submissionId)
    .first<SubmissionRow>();

  if (!submissionRow) {
    return errorResponse(c, 'NOT_FOUND', 'Submission not found', 404);
  }

  const submission = toSubmission(submissionRow);
  // Include both wrapped and top-level fields for backward compatibility.
  return c.json({ submission, ...submission });
}

// Preferred endpoints
app.get('/forms/:formId/submissions', requireAuth, async (c) => {
  return handleListSubmissions(c);
});

app.get('/forms/:formId/submissions/:submissionId', requireAuth, async (c) => {
  return handleGetSubmission(c, c.req.param('submissionId'));
});

// Legacy endpoints (backward compatible)
app.get('/form/:form_id/submissions', requireAuth, async (c) => {
  return handleListSubmissions(c);
});

app.get('/form/:form_id/submissions/:id', requireAuth, async (c) => {
  return handleGetSubmission(c, c.req.param('id'));
});

// Consistent 404 for unknown routes
app.notFound((c) => {
  return errorResponse(c, 'NOT_FOUND', 'Route not found', 404);
});

app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return errorResponse(c, 'INTERNAL_ERROR', 'Internal server error', 500);
});

export default app;
