import type { Env, Form } from './types';

export async function checkAndIncrementUsage(
  db: D1Database,
  formId: string,
  monthlyLimit: number,
  monthKey: string
): Promise<boolean> {
  // Atomically increment existing row only if count < limit.
  // Returns true if the increment was applied, false if the limit is reached.
  const updateResult = await db.prepare(
    'UPDATE usage SET count = count + 1 WHERE form_id = ? AND month = ? AND count < ?'
  ).bind(formId, monthKey, monthlyLimit).run();

  if (updateResult.meta.changes > 0) {
    return true;
  }

  // Row may not exist yet; insert with count = 1.
  // INSERT OR IGNORE handles races where another request created the row first.
  const insertResult = await db.prepare(
    'INSERT OR IGNORE INTO usage (form_id, month, count) VALUES (?, ?, 1)'
  ).bind(formId, monthKey).run();

  if (insertResult.meta.changes > 0) {
    return true;
  }

  // Row existed but count >= limit (or was created by a concurrent request).
  // This also covers a race where another request incremented after our failed update.
  const usage = await db.prepare(
    'SELECT count FROM usage WHERE form_id = ? AND month = ?'
  ).bind(formId, monthKey).first<{ count: number }>();

  return !!(usage && usage.count < monthlyLimit);
}

export async function sendEmailNotification(
  form: Form,
  data: unknown,
  env: Pick<Env, 'RESEND_API_KEY' | 'SENDGRID_API_KEY' | 'EMAIL_FROM' | 'EMAIL_TO'>
): Promise<void> {
  const emailTo = form.email_to || env.EMAIL_TO;
  const emailFrom = form.email_from || env.EMAIL_FROM || 'noreply@formbackend.dev';
  const resendApiKey = form.resend_api_key || env.RESEND_API_KEY;
  const sendgridApiKey = form.sendgrid_api_key || env.SENDGRID_API_KEY;

  if (!emailTo) {
    throw new Error('No email recipient configured');
  }

  const bodyText = JSON.stringify(data, null, 2);

  // Try Resend first
  if (resendApiKey) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: emailFrom,
        to: emailTo,
        subject: `New submission for form ${form.id}`,
        text: bodyText
      })
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`Resend API error: ${response.status} ${errorText}`);
    }
    return;
  }

  // Try SendGrid
  if (sendgridApiKey) {
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${sendgridApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: emailTo }] }],
        from: { email: emailFrom },
        subject: `New submission for form ${form.id}`,
        content: [{ type: 'text/plain', value: bodyText }]
      })
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`SendGrid API error: ${response.status} ${errorText}`);
    }
    return;
  }

  throw new Error('No email API key configured');
}

export async function sendWebhook(webhookUrl: string, payload: unknown): Promise<void> {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'form-backend-api/1.0'
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`Webhook error: ${response.status} ${errorText}`);
  }
}
