# Google OAuth setup guide (owner action)

The hosted workspace platform authenticates with **Google Sign-In** through
Better Auth. Until the credentials below exist, `/api/auth/*` and
`/api/workspace/*` answer `503 auth-not-configured` and the public judge demo
keeps working anonymously. No fake login flow is used.

## 1. Create the OAuth client

1. Open <https://console.cloud.google.com/apis/credentials>.
2. Create (or select) a project for After the Click.
3. Configure the **OAuth consent screen**:
   - User type: External.
   - App name: `After the Click`.
   - Scopes requested: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
     (these are the only scopes; no Gmail, Drive or other Google data).
   - Test users: add the owner account while the app is in Testing.
4. Create credentials → **OAuth client ID** → Application type **Web application**.
5. **Authorized JavaScript origins**
   - `https://aftertheclick.vercel.app` (only if sign-in is ever enabled there;
     the stable release stays sign-in-free until promoted deliberately)
   - each preview origin you intend to use, e.g. `https://atc-next.vercel.app`
   - for local development: `http://localhost:4174`
6. **Authorized redirect URIs** (exact, HTTPS in production)
   - `https://<preview-origin>/api/auth/callback/google`
   - `http://localhost:4174/api/auth/callback/google` (local development only)
7. Copy the client ID and client secret. Do **not** paste them into chat,
   tickets or the repository. Enter them directly into Vercel environment
   variables (step 2).

## 2. Configure environment variables

In the Vercel project (preview environment for the `product/next` branch):

| Variable | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | from step 1 |
| `GOOGLE_CLIENT_SECRET` | from step 1 |
| `BETTER_AUTH_SECRET` | a long random string (`openssl rand -base64 32`) |
| `DATABASE_URL` | Neon PostgreSQL connection string for the development branch |
| `PUBLIC_ORIGIN` | the preview origin, e.g. `https://atc-next.vercel.app` |

Local development uses a `.env.local` file (git-ignored) with the same names;
`PUBLIC_ORIGIN=http://localhost:4174`.

## 3. Create the development database branch

1. In the Neon console, create a **branch** of the existing project database
   (never reuse another project's database).
2. Copy its pooled connection string into `DATABASE_URL`.

## 4. Apply the schema

```sh
DATABASE_URL="postgres://…" node scripts/db-migrate.mjs
```

The script prints the applied better-auth tables and workspace migrations and
refuses to run unsafe schema changes automatically.

## 5. Verify

- `GET /api/auth/ok` → `200 {"ok":true}`? (Better Auth answers `404`-free health via `/api/auth/ok`)
- Unauthenticated: `GET /api/workspace/overview` → `401`, and the public demo still works signed out.
- `GET /api/auth/sign-in/social?provider=google` → `302` to `accounts.google.com`.
- After completing Google consent, the browser returns to the app signed in,
  with a personal workspace provisioned automatically.
