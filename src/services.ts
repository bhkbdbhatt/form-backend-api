import type { Env, Form } from './types';

const INCREMENT_USAGE_SQL =
  'UPDATE usage SET count = count + 1 WHERE form_id = ? AND month = ? AND count < ?';
const INSERT_USAGE_ROW_SQL =
  'INSERT OR IGNORE INTO usage (form_id, month, count) VALUES (?, ?, 1)';

/**
 * Atomically claim one unit of monthly quota. Returns true only when this
 * call incremented (or created) the counter; false when the limit is
 * already reached. A true result is always counted — callers must
 * decrementUsage() if they then fail to store the submission.
 */
export async function tryIncrementUsage(
  db: D1Database,
  formId: string,
  monthlyLimit: number,
  monthKey: string
): Promise<boolean> {
  if (monthlyLimit <= 0) return false;

  const updated = await db
    .prepare(INCREMENT_USAGE_SQL)
    .bind(formId, monthKey, monthlyLimit)
    .run();
  if (updated.meta.changes > 0) return true;

  // Row may not exist yet; INSERT OR IGNORE handles the create race.
  const inserted = await db.prepare(INSERT_USAGE_ROW_SQL).bind(formId, monthKey).run();
  if (inserted.meta.changes > 0) return true; // count = 1 <= limit (limit >= 1 here)

  // A concurrent request created the row between our UPDATE and INSERT.
  // Retry the conditional increment once so this call is counted exactly once.
  const retried = await db
    .prepare(INCREMENT_USAGE_SQL)
    .bind(formId, monthKey, monthlyLimit)
    .run();
  return retried.meta.changes > 0;
}

export async function decrementUsage(
  db: D1Database,
  formId: string,
  monthKey: string
): Promise<void> {
  await db
    .prepare('UPDATE usage SET count = count - 1 WHERE form_id = ? AND month = ? AND count > 0')
    .bind(formId, monthKey)
    .run();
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
