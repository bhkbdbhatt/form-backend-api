import { Form } from './types';

export async function checkAndIncrementUsage(
  db: D1Database,
  formId: string,
  monthlyLimit: number,
  monthKey: string
): Promise<boolean> {
  // Get current usage
  const usage = await db.prepare(
    'SELECT count FROM usage WHERE form_id = ? AND month = ?'
  ).bind(formId, monthKey).first<{ count: number }>();

  const currentCount = usage?.count || 0;

  if (currentCount >= monthlyLimit) {
    return false;
  }

  // Increment usage
  if (usage) {
    await db.prepare(
      'UPDATE usage SET count = count + 1 WHERE form_id = ? AND month = ?'
    ).bind(formId, monthKey).run();
  } else {
    await db.prepare(
      'INSERT INTO usage (form_id, month, count) VALUES (?, ?, 1)'
    ).bind(formId, monthKey).run();
  }

  return true;
}

export async function sendEmailNotification(form: Form, data: any): Promise<void> {
  const emailTo = form.email_to;
  const emailFrom = form.email_from || 'noreply@formbackend.dev';

  // Try Resend first
  if (form.resend_api_key) {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${form.resend_api_key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: emailFrom,
        to: emailTo,
        subject: `New submission for form ${form.id}`,
        text: JSON.stringify(data, null, 2)
      })
    });
    return;
  }

  // Try SendGrid
  if (form.sendgrid_api_key) {
    await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${form.sendgrid_api_key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: emailTo }] }],
        from: { email: emailFrom },
        subject: `New submission for form ${form.id}`,
        content: [{ type: 'text/plain', value: JSON.stringify(data, null, 2) }]
      })
    });
    return;
  }
}

export async function sendWebhook(webhookUrl: string, payload: any): Promise<void> {
  await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'form-backend-api/1.0'
    },
    body: JSON.stringify(payload)
  });
}
