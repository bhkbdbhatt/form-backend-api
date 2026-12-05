-- Forms table: stores form config (owner, email/webhook settings, plan)
CREATE TABLE IF NOT EXISTS forms (
  id TEXT PRIMARY KEY,
  api_key TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free', -- 'free' or 'paid'
  monthly_limit INTEGER NOT NULL DEFAULT 100,
  email_to TEXT,
  email_from TEXT,
  resend_api_key TEXT,
  sendgrid_api_key TEXT,
  webhook_url TEXT,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- Submissions table
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  form_id TEXT NOT NULL,
  data TEXT NOT NULL, -- JSON blob
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  FOREIGN KEY (form_id) REFERENCES forms(id) ON DELETE CASCADE
);

-- Usage tracking per month
CREATE TABLE IF NOT EXISTS usage (
  form_id TEXT NOT NULL,
  month TEXT NOT NULL, -- YYYY-MM
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (form_id, month),
  FOREIGN KEY (form_id) REFERENCES forms(id) ON DELETE CASCADE
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_submissions_form_id ON submissions(form_id);
CREATE INDEX IF NOT EXISTS idx_submissions_created_at ON submissions(created_at);
CREATE INDEX IF NOT EXISTS idx_usage_month ON usage(month);
