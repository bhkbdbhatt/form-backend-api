import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { Env, Form, SubmissionRow } from './types';
import { getMonthKey, generateId, getClientInfo } from './utils';
import { checkAndIncrementUsage, sendEmailNotification, sendWebhook } from './services';

const app = new Hono<{ Bindings: Env }>();

// Enable CORS for frontend submissions
app.use('/*', cors());

app.get('/', (c) => {
  return c.json({
    name: 'form-backend-api',
    status: 'ok',
    docs: '/docs'
  });
});

// POST /form/:form_id - Accept any JSON body (public write key = form_id)
app.post('/form/:form_id', async (c) => {
  const formId = c.req.param('form_id');
  const db = c.env.DB;

  // Get form config
  const form = await db.prepare('SELECT * FROM forms WHERE id = ?').bind(formId).first<Form>();
  
  if (!form) {
    // For MVP, auto-create form on first submission if not exists (dev friendly)
    // In production, forms would be created via admin API
    const apiKey = generateId();
    await db.prepare(
      'INSERT INTO forms (id, api_key, plan, monthly_limit) VALUES (?, ?, ?, ?)'
    ).bind(formId, apiKey, 'free', 100).run();
  }

  const formConfig = form || await db.prepare('SELECT * FROM forms WHERE id = ?').bind(formId).first<Form>();
  if (!formConfig) {
    return c.json({ error: 'Form not found' }, 404);
  }

  // Parse JSON body
  let body: any;
  try {
    body = await c.req.json();
  } catch (e) {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  // Check usage limits
  const monthKey = getMonthKey();
  const allowed = await checkAndIncrementUsage(db, formId, formConfig.monthly_limit, monthKey);
  
  if (!allowed) {
    return c.json({ error: 'Monthly submission limit reached' }, 429);
  }

  // Store submission
  const submissionId = generateId();
  const { ip, userAgent } = getClientInfo(c.req.raw);
  
  await db.prepare(
    'INSERT INTO submissions (id, form_id, data, ip, user_agent) VALUES (?, ?, ?, ?, ?)'
  ).bind(submissionId, formId, JSON.stringify(body), ip, userAgent).run();

  // Optionally send email notification
  if ((formConfig.email_to && formConfig.resend_api_key) || (formConfig.email_to && formConfig.sendgrid_api_key)) {
    try {
      await sendEmailNotification(formConfig, body);
    } catch (e) {
      // Don't fail the request if notification fails
      console.error('Email notification failed:', e);
    }
  }

  // Optionally fire webhook
  if (formConfig.webhook_url) {
    try {
      await sendWebhook(formConfig.webhook_url, {
        form_id: formId,
        submission_id: submissionId,
        data: body,
        created_at: Math.floor(Date.now() / 1000)
      });
    } catch (e) {
      console.error('Webhook failed:', e);
    }
  }

  return c.json({
    success: true,
    id: submissionId,
    message: 'Submission received'
  }, 201);
});

// Auth middleware for reads
const requireAuth = async (c: any, next: any) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const apiKey = authHeader.substring(7);
  const formId = c.req.param('form_id');
  const db = c.env.DB;
  
  const form = await db.prepare('SELECT api_key FROM forms WHERE id = ?').bind(formId).first<Form>();
  
  if (!form || form.api_key !== apiKey) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  await next();
};

// GET /form/:form_id/submissions - list submissions (auth required)
app.get('/form/:form_id/submissions', requireAuth, async (c) => {
  const formId = c.req.param('form_id');
  const db = c.env.DB;
  
  const { results } = await db.prepare(
    'SELECT id, form_id, data, ip, user_agent, created_at FROM submissions WHERE form_id = ? ORDER BY created_at DESC LIMIT 100'
  ).bind(formId).all<SubmissionRow>();
  
  const submissions = results.map(s => ({
    ...s,
    data: JSON.parse(s.data)
  }));
  
  return c.json({ submissions });
});

// GET /form/:form_id/submissions/:id - single submission
app.get('/form/:form_id/submissions/:id', requireAuth, async (c) => {
  const formId = c.req.param('form_id');
  const submissionId = c.req.param('id');
  const db = c.env.DB;
  
  const submission = await db.prepare(
    'SELECT * FROM submissions WHERE form_id = ? AND id = ?'
  ).bind(formId, submissionId).first<SubmissionRow>();
  
  if (!submission) {
    return c.json({ error: 'Submission not found' }, 404);
  }
  
  return c.json({
    ...submission,
    data: JSON.parse(submission.data)
  });
});

export default app;
