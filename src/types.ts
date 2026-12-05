export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
  RESEND_API_KEY?: string;
  SENDGRID_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_TO?: string;
}

export type Plan = 'free' | 'paid';

export interface Form {
  id: string;
  api_key: string;
  plan: Plan;
  monthly_limit: number;
  email_to?: string | null;
  email_from?: string | null;
  resend_api_key?: string | null;
  sendgrid_api_key?: string | null;
  webhook_url?: string | null;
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

export interface Submission {
  id: string;
  form_id: string;
  data: unknown;
  ip: string | null;
  user_agent: string | null;
  created_at: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface Pagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}
