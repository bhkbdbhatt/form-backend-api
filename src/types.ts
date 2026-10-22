export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
  RESEND_API_KEY?: string;
  SENDGRID_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_TO?: string;
}

export interface Form {
  id: string;
  api_key: string;
  plan: 'free' | 'paid';
  monthly_limit: number;
  email_to?: string;
  email_from?: string;
  resend_api_key?: string;
  sendgrid_api_key?: string;
  webhook_url?: string;
  created_at: number;
}

export interface SubmissionRow {
  id: string;
  form_id: string;
  data: string;
  ip?: string;
  user_agent?: string;
  created_at: number;
}
