# Repo Exchange

A catalogue for discovering and comparing GitHub repositories, with a review queue for submissions, repository details, personal watchlists and optional email alerts.

The live site is [repoexchange.web.id](https://repoexchange.web.id).

## Source and build

The app is a Cloudflare Worker written in JavaScript. Its data is stored in Neon Postgres; sign-in uses Neon Auth. The `migrations/` directory contains database schema changes.

```sh
npm ci
npm run build
```

The build writes the Worker to `dist/server/index.js`. Hosting configuration is in `.openai/hosting.json` and refers to the existing ChatGPT Site. A separate deployment needs its own hosting configuration and services.

## Configuration

Provide these as deployment environment variables or secrets, not in source control:

- `DATABASE_URL`: Neon Postgres connection string.
- `NEON_AUTH_BASE_URL`: Neon Auth endpoint.
- `ADMIN_EMAIL`: email address permitted to manage the review queue.
- `ALERTS_ENCRYPTION_KEY`: encryption key used when storing the email provider key, if configured through the app.
- `RESEND_API_KEY`: optional Resend key for email alerts.

The database data, authentication credentials, provider keys, and scheduled automations are not included in this repository. Apply the migrations in order when preparing a new database, and configure authentication, secrets and scheduled jobs separately before deploying.

## Review process

Submissions undergo a first-stage review. An administrator makes the final decision to publish. Engineering reviews are public comments and are not security audits.
