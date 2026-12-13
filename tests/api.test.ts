import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { getMonthKey, MAX_BODY_BYTES, MAX_TOP_LEVEL_KEYS } from '../src/utils';
import { isSafeWebhookUrl, sendWebhook } from '../src/services';
import { FakeD1 } from './fake-d1';

function setup(formOverrides: Parameters<FakeD1['seedForm']>[0] = {}) {
  const db = new FakeD1();
  db.seedForm(formOverrides);
  const env = { DB: db.asD1(), ENVIRONMENT: 'test' };
  return { db, env };
}

const post = (env: unknown, formId: string, body: unknown) =>
  app.request(`/forms/${formId}/submissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }, env as never);

const authHeaders = { Authorization: 'Bearer secret-key' };

describe('characterization: public submit', () => {
  it('accepts a valid object, stores it, and returns 201 with documented shape', async () => {
    const { db, env } = setup();
    const res = await post(env, 'test-form', { email: 'a@example.com', message: 'Hi' });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.submission).toMatchObject({ form_id: 'test-form' });
    expect(body.id).toBe(body.submission.id);
    expect(body.message).toBe('Submission received');
    expect(db.submissions.size).toBe(1);
    const stored = [...db.submissions.values()][0];
    expect(JSON.parse(stored.data)).toEqual({ email: 'a@example.com', message: 'Hi' });
  });

  it('rejects array and scalar bodies with 422 VALIDATION_ERROR', async () => {
    const { db, env } = setup();
    for (const payload of [[1, 2], '"hello"', 42, null]) {
      const res = await post(env, 'test-form', payload);
      expect(res.status).toBe(422);
      const body = await res.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(db.submissions.size).toBe(0);
  });

  it('rejects malformed JSON with 400 BAD_REQUEST', async () => {
    const { env } = setup();
    const res = await post(env, 'test-form', '{oops');
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('BAD_REQUEST');
  });

  it('auto-creates an unknown form on first valid submission', async () => {
    const { db, env } = setup();
    const res = await post(env, 'brand-new', { x: 1 });
    expect(res.status).toBe(201);
    expect(db.forms.has('brand-new')).toBe(true);
    expect(db.forms.get('brand-new')?.monthly_limit).toBe(100);
  });

  it('returns 429 once the monthly limit is reached (sequential)', async () => {
    const { db, env } = setup({ monthly_limit: 2 });
    expect((await post(env, 'test-form', { n: 1 })).status).toBe(201);
    expect((await post(env, 'test-form', { n: 2 })).status).toBe(201);
    const res = await post(env, 'test-form', { n: 3 });
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('TOO_MANY_REQUESTS');
    expect(db.submissions.size).toBe(2);
  });
});

describe('characterization: authenticated reads', () => {
  it('rejects missing and wrong credentials with identical 401', async () => {
    const { env } = setup();
    const noAuth = await app.request('/forms/test-form/submissions', {}, env as never);
    const wrong = await app.request(
      '/forms/test-form/submissions',
      { headers: { Authorization: 'Bearer nope' } },
      env as never,
    );
    expect(noAuth.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect((await noAuth.json()).error).toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Missing or invalid Authorization header',
    });
    const wrongBody = await wrong.json();
    expect(wrongBody.error).toMatchObject({ code: 'UNAUTHORIZED', message: 'Invalid credentials' });
    // Unknown form + any key is indistinguishable from wrong key (no enumeration).
    const unknownForm = await app.request(
      '/forms/does-not-exist/submissions',
      { headers: { Authorization: 'Bearer whatever' } },
      env as never,
    );
    expect(unknownForm.status).toBe(401);
    expect(await unknownForm.json()).toEqual(wrongBody);
  });

  it('lists submissions newest-first with pagination metadata', async () => {
    const { db, env } = setup();
    for (let i = 0; i < 25; i++) db.seedSubmission({ id: `s${i}`, created_at: 1000 + i });

    const res = await app.request(
      '/forms/test-form/submissions?page=2&pageSize=10',
      { headers: authHeaders },
      env as never,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.submissions).toHaveLength(10);
    expect(body.submissions[0].id).toBe('s14');
    expect(body.pagination).toEqual({ page: 2, pageSize: 10, totalItems: 25, totalPages: 3 });
  });

  it('caps pageSize at 100', async () => {
    const { env } = setup();
    const res = await app.request(
      '/forms/test-form/submissions?pageSize=500',
      { headers: authHeaders },
      env as never,
    );
    expect((await res.json()).pagination.pageSize).toBe(100);
  });

  it('gets a single submission (wrapped + flat fields) and 404s unknown ids', async () => {
    const { db, env } = setup();
    db.seedSubmission({ id: 'only', data: JSON.stringify({ hello: 'world' }) });

    const ok = await app.request('/forms/test-form/submissions/only', { headers: authHeaders }, env as never);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.submission).toMatchObject({ id: 'only', data: { hello: 'world' } });
    expect(body.id).toBe('only');

    const missing = await app.request(
      '/forms/test-form/submissions/nope',
      { headers: authHeaders },
      env as never,
    );
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe('NOT_FOUND');
  });
});

describe('characterization: legacy routes', () => {
  it('supports POST /form/:form_id and the legacy GETs', async () => {
    const { env } = setup();
    const created = await app.request('/form/test-form', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ legacy: true }),
    }, env as never);
    expect(created.status).toBe(201);
    const { id } = await created.json();

    const list = await app.request('/form/test-form/submissions', { headers: authHeaders }, env as never);
    expect(list.status).toBe(200);
    expect((await list.json()).submissions).toHaveLength(1);

    const one = await app.request(`/form/test-form/submissions/${id}`, { headers: authHeaders }, env as never);
    expect(one.status).toBe(200);
  });
});

describe('task 3: atomic quota', () => {
  it('rejects everything when monthly_limit is 0 and stores/counts nothing', async () => {
    const { db, env } = setup({ monthly_limit: 0 });
    const res = await post(env, 'test-form', { n: 1 });
    expect(res.status).toBe(429);
    expect(db.submissions.size).toBe(0);
    expect(db.usageCount('test-form', getMonthKey())).toBe(0);
  });

  it('admits exactly `limit` of a concurrent burst and counts exactly those', async () => {
    const { db, env } = setup({ monthly_limit: 5 });
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => post(env, 'test-form', { n: i })),
    );
    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429, 429, 429, 429, 429, 429, 429]);
    expect(db.submissions.size).toBe(5);
    expect(db.usageCount('test-form', getMonthKey())).toBe(5);
  });

  it('decrements the reservation when the submission insert fails', async () => {
    const { db, env } = setup({ monthly_limit: 2 });
    db.failNextSubmissionInsert = true;
    const failed = await post(env, 'test-form', { n: 1 });
    expect(failed.status).toBe(500);
    expect(db.submissions.size).toBe(0);
    expect(db.usageCount('test-form', getMonthKey())).toBe(0);

    const ok = await post(env, 'test-form', { n: 2 });
    expect(ok.status).toBe(201);
    expect(db.usageCount('test-form', getMonthKey())).toBe(1);
  });

  it('stores nothing and returns 500 when recording usage fails', async () => {
    const { db, env } = setup();
    db.failNextUsageUpdate = true;
    const res = await post(env, 'test-form', { n: 1 });
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR');
    expect(db.submissions.size).toBe(0);
    expect(db.usageCount('test-form', getMonthKey())).toBe(0);
  });
});

describe('task 4: validate before provisioning', () => {
  it('creates no form row for malformed JSON or non-object bodies', async () => {
    const { db, env } = setup();
    const badJson = await post(env, 'ghost-form', '{oops');
    expect(badJson.status).toBe(400);
    const arrayBody = await post(env, 'ghost-form', [1, 2]);
    expect(arrayBody.status).toBe(422);
    expect(db.forms.has('ghost-form')).toBe(false);
    expect(db.submissions.size).toBe(0);
  });

  it('rejects invalid formIds with 400 and creates nothing', async () => {
    const { db, env } = setup();
    const longId = 'a'.repeat(129);
    expect((await post(env, longId, { x: 1 })).status).toBe(400);
    expect((await post(env, 'bad%20id', { x: 1 })).status).toBe(400);
    expect(db.forms.has(longId)).toBe(false);
    expect(db.forms.has('bad id')).toBe(false);
    expect(db.submissions.size).toBe(0);
  });

  it('races safely on concurrent first submissions for a new form', async () => {
    const { db, env } = setup();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => post(env, 'race-form', { n: i })),
    );
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    expect([...db.forms.keys()].filter((id) => id === 'race-form')).toHaveLength(1);
    expect([...db.submissions.values()].filter((s) => s.form_id === 'race-form')).toHaveLength(8);
    expect(db.usageCount('race-form', getMonthKey())).toBe(8);
  });
});

describe('task 5: payload limits', () => {
  const sizedBody = (bytes: number) => {
    const overhead = '{"data":""}'.length;
    return `{"data":"${'x'.repeat(bytes - overhead)}"}`;
  };

  it('accepts a body at exactly MAX_BODY_BYTES and rejects one byte over with 413', async () => {
    const { db, env } = setup();
    expect((await post(env, 'test-form', sizedBody(MAX_BODY_BYTES))).status).toBe(201);

    const over = await post(env, 'test-form', sizedBody(MAX_BODY_BYTES + 1));
    expect(over.status).toBe(413);
    const body = await over.json();
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(body.error.details).toMatchObject({ maxBytes: MAX_BODY_BYTES });
    expect(db.submissions.size).toBe(1);
  });

  it('rejects oversize bodies before provisioning a new form', async () => {
    const { db, env } = setup();
    const res = await post(env, 'big-ghost', sizedBody(MAX_BODY_BYTES + 1));
    expect(res.status).toBe(413);
    expect(db.forms.has('big-ghost')).toBe(false);
    expect(db.submissions.size).toBe(0);
  });

  it('accepts exactly MAX_TOP_LEVEL_KEYS keys and rejects one more with 422', async () => {
    const { db, env } = setup();
    const keys = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i]));

    expect((await post(env, 'test-form', keys(MAX_TOP_LEVEL_KEYS))).status).toBe(201);

    const tooMany = await post(env, 'test-form', keys(MAX_TOP_LEVEL_KEYS + 1));
    expect(tooMany.status).toBe(422);
    const body = await tooMany.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toMatchObject({ maxKeys: MAX_TOP_LEVEL_KEYS });
    expect(db.submissions.size).toBe(1);
  });
});

describe('task 6: hashed keys + scoped CORS', () => {
  it('stores only a hash for auto-created forms', async () => {
    const { db, env } = setup();
    expect((await post(env, 'hash-form', { x: 1 })).status).toBe(201);
    expect(db.forms.get('hash-form')?.api_key).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('migrates legacy plaintext keys on first successful auth and still rejects wrong keys identically', async () => {
    const { db, env } = setup();
    expect(db.forms.get('test-form')?.api_key).toBe('secret-key');

    const first = await app.request(
      '/forms/test-form/submissions',
      { headers: authHeaders },
      env as never,
    );
    expect(first.status).toBe(200);
    const migrated = db.forms.get('test-form')?.api_key ?? '';
    expect(migrated).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(migrated).not.toContain('secret-key');

    const second = await app.request(
      '/forms/test-form/submissions',
      { headers: authHeaders },
      env as never,
    );
    expect(second.status).toBe(200);

    const wrong = await app.request(
      '/forms/test-form/submissions',
      { headers: { Authorization: 'Bearer wrong-key' } },
      env as never,
    );
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error.message).toBe('Invalid credentials');
  });

  it('keeps POST any-origin but scopes GET CORS to ALLOWED_ORIGINS', async () => {
    const { env } = setup();
    const postRes = await app.request('/forms/test-form/submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ x: 1 }),
    }, env as never);
    expect(postRes.headers.get('access-control-allow-origin')).toBe('*');

    const getDenied = await app.request('/forms/test-form/submissions', {
      headers: { ...authHeaders, Origin: 'https://evil.example' },
    }, env as never);
    expect(getDenied.headers.get('access-control-allow-origin')).not.toBe('*');

    const allowEnv = { ...env, ALLOWED_ORIGINS: 'https://app.example.com' };
    const getAllowed = await app.request('/forms/test-form/submissions', {
      headers: { ...authHeaders, Origin: 'https://app.example.com' },
    }, allowEnv as never);
    expect(getAllowed.headers.get('access-control-allow-origin')).toBe('https://app.example.com');

    const getDenied2 = await app.request('/forms/test-form/submissions', {
      headers: { ...authHeaders, Origin: 'https://evil.example' },
    }, allowEnv as never);
    expect(getDenied2.headers.get('access-control-allow-origin')).not.toBe('*');
  });
});

describe('task 7: bounded notifications', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('classifies webhook URL safety (https public only)', () => {
    expect(isSafeWebhookUrl('https://hooks.example.com/hook')).toBe(true);
    expect(isSafeWebhookUrl('http://hooks.example.com/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://127.0.0.1/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://10.0.0.5/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://172.16.0.1/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://172.31.255.255/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://172.32.0.1/hook')).toBe(true);
    expect(isSafeWebhookUrl('https://192.168.1.1/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeWebhookUrl('https://100.64.0.1/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://[::1]/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://localhost/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://printer.local/hook')).toBe(false);
    expect(isSafeWebhookUrl('https://user:pass@hooks.example.com/hook')).toBe(false);
    expect(isSafeWebhookUrl('not a url')).toBe(false);
  });

  it('times out a hanging webhook fetch via AbortSignal', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );
    const started = Date.now();
    await expect(sendWebhook('https://hooks.example.com/hook', { x: 1 }, 50)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('skips unsafe webhook URLs without fetching, still stores and returns 201', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db, env } = setup({ webhook_url: 'http://127.0.0.1:8080/hook' });

    const res = await post(env, 'test-form', { x: 1 });
    expect(res.status).toBe(201);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.submissions.size).toBe(1);
  });

  it('fires a safe https webhook with the unchanged payload shape', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { env } = setup({ webhook_url: 'https://hooks.example.com/hook' });

    const res = await post(env, 'test-form', { x: 1 });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe('https://hooks.example.com/hook');
    expect(JSON.parse(init.body)).toEqual({
      form_id: 'test-form',
      submission_id: body.id,
      data: { x: 1 },
      created_at: body.submission.created_at,
    });
  });

  it('does not fail the request when email notification fails', async () => {
    const fetchMock = vi.fn(async () => new Response('boom', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db, env } = setup({ email_to: 'owner@example.com', resend_api_key: 're_test' });

    const res = await post(env, 'test-form', { x: 1 });
    expect(res.status).toBe(201);
    expect(db.submissions.size).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('api.resend.com');
  });
});
