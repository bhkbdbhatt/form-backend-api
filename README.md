# form-backend-api

Dead-simple form backend API for static websites. Deploy in <5 min on Cloudflare Workers.

## Quick Start

### 1) Deploy to Cloudflare

```bash
npm install
wrangler login
wrangler d1 create form-backend-db
# Update wrangler.jsonc with the database_id from the output
wrangler d1 execute form-backend-db --file=./schema.sql
wrangler deploy
```

### 2) Frontend Integration (3 lines)

```js
fetch("https://your-worker.workers.dev/form/YOUR_FORM_ID", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "test@example.com", message: "Hi" })
});
```

## API

### POST /form/:form_id
Accepts any JSON body, stores submission, optionally sends email/webhook.

### GET /form/:form_id/submissions (auth required)
List submissions. Header: `Authorization: Bearer <API_KEY>`

### GET /form/:form_id/submissions/:id (auth required)
Get single submission. Header: `Authorization: Bearer <API_KEY>`

## Limits
- Free: 100 submissions/month per form
- Paid: $9/mo for 1000 submissions/month per form

## Configuration (optional)
Set secrets via `wrangler secret put`:
- `RESEND_API_KEY` (or `SENDGRID_API_KEY`)
- `EMAIL_FROM`, `EMAIL_TO` for notifications
- `WEBHOOK_URL` for each form (stored in DB or passed differently; MVP stores in forms table)
- `API_KEY` for admin reads

## Schema
See `schema.sql`
