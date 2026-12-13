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
fetch("https://your-worker.workers.dev/forms/YOUR_FORM_ID/submissions", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "test@example.com", message: "Hi" })
});
```

## API

### `POST /forms/:formId/submissions` (public)
Accepts a JSON object body, stores the submission, and optionally sends email/webhook notifications.

- **Body:** any JSON object (arrays/primitives are rejected)
- **Success (201):**
  ```json
  {
    "success": true,
    "submission": { "id": "...", "form_id": "YOUR_FORM_ID", "created_at": 1730000000 },
    "id": "...",
    "message": "Submission received"
  }
  ```
  (`id` and `message` are kept for backward compatibility.)

### `GET /forms/:formId/submissions` (auth required)
List submissions for a form (newest first), paginated.

- **Auth:** `Authorization: Bearer <API_KEY>`
- **Query params:** `page` (default `1`), `pageSize` (default `20`, max `100`)
- **Success (200):**
  ```json
  {
    "submissions": [
      { "id": "...", "form_id": "...", "data": { "email": "..." }, "ip": null, "user_agent": "...", "created_at": 1730000000 }
    ],
    "pagination": { "page": 1, "pageSize": 20, "totalItems": 1, "totalPages": 1 }
  }
  ```

### `GET /forms/:formId/submissions/:submissionId` (auth required)
Get a single submission.

- **Auth:** `Authorization: Bearer <API_KEY>`
- **Success (200):**
  ```json
  {
    "submission": { "id": "...", "form_id": "...", "data": { "email": "..." }, "ip": null, "user_agent": "...", "created_at": 1730000000 },
    "id": "...",
    "form_id": "...",
    "data": { "email": "..." },
    "created_at": 1730000000
  }
  ```
  (Top-level submission fields are included for backward compatibility.)

## Error Format
All errors use a consistent shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Submission body must be a JSON object",
    "details": { "expected": "object", "received": "array" }
  }
}
```

Common codes: `BAD_REQUEST`, `UNAUTHORIZED`, `NOT_FOUND`, `VALIDATION_ERROR`, `PAYLOAD_TOO_LARGE`, `TOO_MANY_REQUESTS`, `INTERNAL_ERROR`.

## Legacy Endpoints (backward compatible)
These still work, but prefer the `/forms/...` routes above:

- `POST /form/:form_id`
- `GET /form/:form_id/submissions`
- `GET /form/:form_id/submissions/:id`

## Limits
- Free: 100 submissions/month per form
- Paid: $9/mo for 1000 submissions/month per form

## Configuration (optional)
Set secrets via `wrangler secret put`:
- `RESEND_API_KEY` (or `SENDGRID_API_KEY`)
- `EMAIL_FROM`, `EMAIL_TO` for notifications

Per-form notification/webhook settings are stored in the `forms` table (`email_to`, `email_from`, `resend_api_key`, `sendgrid_api_key`, `webhook_url`).

## Notes
- The `formId` in the public submit URL acts as a write key (treat it as secret-ish; don't publish it broadly if you care about spam).
- Monthly usage is enforced atomically in D1 (`usage` table) to reduce overage races.

## Schema
See `schema.sql`.
