# S16: Confirm the email address of a new account

| Field | Value |
|---|---|
| Slice | S16 |
| Requirements | FR-01; AC-01.1 as amended in PRD v1.4; decision D-31 |
| Plan version used | v16 (v17 adds this slice) |
| Lead | Abdul Hannan Rauf |
| Mode | HITL: a new library, an outside service (Gmail) and a change to sign-up and sign-in |
| Agent | Claude Code (Opus 5.5) |
| Branch | `slice/S16-email-verification` |
| Date | 30 Nov 2026 |

## 1. Select

On 30 Nov 2026 Abdul Hannan Rauf asked whether sign-up could send a confirmation message to the person's Gmail "to confirm its me". The agent proposed the fastest way (Gmail SMTP with an App Password through `nodemailer`). He chose it, asked for it in the original project ("it should be a part of the orig kalender proj"), and did the human part himself:
- 2-Step Verification and an App Password on a project Gmail account;
- the Vercel variables `SMTP_USER` and `SMTP_PASS`.

The agent never saw the password.

## 2. Context loaded

- AGENTS.md:
  - section 2 lists the agreed server libraries;
  - section 5: tokens are stored only as hashes, logs hold no addresses or links;
  - section 7: a new library and a PRD change need human approval.
- PRD FR-01 and AC-01.1. Architecture section 8: sessions as an httpOnly cookie with a SHA-256 token hash.
- `identity` module (S01, S09): `registerAccount`, `signIn`, the timing-safe dummy hash, and the account deletion steps.

**Approvals (AGENTS.md section 7):** the new library `nodemailer` and the amended AC-01.1 were raised with Abdul Hannan Rauf before coding. His go-ahead ("DONE", after setting up the Gmail and Vercel variables for this design) is the approval. Mahd has not been asked yet.

## 3. Criteria and checks (Gate 1)

| ID | Criterion | Check |
|---|---|---|
| S16-1 | When `SMTP_USER` and `SMTP_PASS` are set, sign-up stores the account unconfirmed, emails a link and starts no session. Only the SHA-256 hash of the link token is stored. | `verify.test.ts` |
| S16-2 | Sign-in of an unconfirmed account is refused with "Confirm your email first", and only after the right password (a wrong one still says "Email or password is wrong"). | test |
| S16-3 | Opening the link confirms the account once and opens Sign in with "Email confirmed". A used link opens Sign in with "This link does not work any more". | test, local check |
| S16-4 | A link older than 24 hours, a made-up token, or no token does not confirm. | test |
| S16-5 | "Send the link again" gives the same answer for any email, sends at most once a minute, sends nothing to a confirmed account, and the old link stops working. | test, local check |
| S16-6 | Signing up again with an unconfirmed email replaces the password and the link (at most once a minute); a confirmed email is refused as taken. | test |
| S16-7 | When the email cannot be sent, the account still exists unconfirmed, the screen says so, and Send again can try later. The log holds no address or link. | test, local check |
| S16-8 | Without the two variables (local runs, CI, tests), sign-up signs in at once as before, so all earlier tests and the `@test.kalender.app` accounts keep working. Accounts made before S16 count as confirmed (migration 009). | test, full suite |
| S16-9 | The link is built from Vercel's own host names (`VERCEL_PROJECT_PRODUCTION_URL` in production, `VERCEL_URL` on a preview), never from the request's Host header. | code review |
| S16-10 | A real email reaches a real Gmail inbox from the preview, and its link confirms the account. | manual, on the preview, by the human |
| S16-11 | No regression: lint, typecheck, web build and all server tests pass. | local, CI |

## 4. HITL or AFK

HITL: it adds a library and an outside service, changes sign-up for every new User, and needs a real inbox for the final check.

## 5. AI implementation

Claude Code made the change on `slice/S16-email-verification`.

**Server:**
- Migration `009_identity_add_email_verification.sql` (owner `identity`):
  - adds `email_verified_at`, `verify_token_hash`, `verify_expires_at` and `verify_sent_at` to `users`;
  - marks existing accounts as confirmed;
  - adds a unique index on the token hash.
- `identity/mail.ts`:
  - `mailer()` returns a Gmail transport from `SMTP_USER` and `SMTP_PASS`, or null when they are missing or under Vitest;
  - `setMailerForTests()` lets tests use a fake;
  - `confirmationMail()` writes the email text.
- `identity/service.ts`:
  - `registerAccount` returns a session, "verify" (sent or failed), or "taken";
  - `resendConfirmation` and `confirmEmail` are new;
  - `signIn` returns "unverified" only after the right password.
- `identity/repository.ts`: `upsertUnverifiedUser`, `replaceVerifyToken` and `confirmByToken`, each a single SQL statement.
- `identity/routes.ts`:
  - register answers `201 {email, verify}` without a cookie when confirmation is on;
  - sign-in answers `403 email_not_verified`;
  - new `POST /api/auth/resend-verification` (always `202`);
  - new `GET /api/auth/verify-email?token=` (redirects `303` to `/sign-in?verified=1` or `0`).

**Web:**
- `session.tsx`: `register` returns `signed-in`, `sent` or `failed`; `resendVerification` is new.
- `AuthPage.tsx`:
  - after sign-up it opens Sign in with the email filled in and "We emailed a confirmation link to …";
  - it shows the "Email confirmed" and "link does not work" notices from `?verified=`;
  - it shows a "Send the link again" button after an unconfirmed sign-in or a failed send.
- `App.tsx`: the two auth routes get their own `key`, so each screen starts fresh.

**Package:** `nodemailer` 10.6.2 and `@types/nodemailer`. The package ships CommonJS, so the function loads it, unlike web-push 4 in S10.

## 6. Checks

Local check, 30 Nov 2026:
- Neon `dev` branch and the local dev servers.
- The API ran with fake SMTP values, so every send failed on purpose; this shows the waiting and Send again screens without a real inbox.
- A throwaway `@test.kalender.app` account, phone-size window (375 x 812).

| ID | Result |
|---|---|
| S16-7 | Pass. Create account opened Sign in with the email filled in, "Your account is created, but the confirmation email could not be sent. Use Send the link again." and the Send the link again button. |
| S16-2 | Pass. Sign in with the right password showed "Confirm your email first. Open the link we emailed you (check Spam too), then sign in." |
| S16-5 | Pass. Send the link again showed "If this account still needs confirming, a new link is on its way. Check Spam too. You can ask again after a minute." |
| S16-3 | Pass. The agent gave the account a known token in the dev database. Opening the link gave `/sign-in?verified=1` with "Email confirmed. Sign in to start."; sign-in then answered 200; the same link again redirected to `verified=0`, which shows "This link does not work any more. Sign in to get a new one." The account was then deleted. |
| S16-1 to S16-8 | `verify.test.ts`: 8 of 8 pass on Neon `dev`; identity tests 35 of 35. |
| S16-9 | Code review: `verifyLink()` in `routes.ts` uses only the Vercel variables when they exist. |
| S16-11 | Pass. Local: lint and `tsc` (server, web, api) clean; full suite 210 passed and 2 skipped, plus 15 Google Calendar tests (225 pass, 8 more than before S16); `npm run build -w web` passes. CI on PR #18: 3 of 3 checks pass. Preview `kalender-hy5azpppx` built (migration step ran) and `/api/health` answers ok. |
| S16-10 | Pass on the second preview. On the first preview (`kalender-hy5azpppx`, built from `e78dd0e`) Abdul Hannan Rauf's sign-up went straight into the app, so the email step was off in that build; the cause was not found, because that build cannot say whether mail is on. `fd64231` added `mail: on/off` to `/api/health` (no address). The next preview (`kalender-78lqmm3bq`) answered `mail: on`; a throwaway `@example.com` sign-up there answered `verify: sent`. Abdul Hannan Rauf then signed up with his real Gmail on that preview, received the email, opened the link and signed in (30 Nov 2026: "its working"). |

## 7. Human decision

**Accept**, Abdul Hannan Rauf, 30 Nov 2026 ("Accept, merge and tag"). Reason: S16-1 to S16-11 pass, including a real Gmail confirmation on the preview (S16-10), and CI is green on PR #18. He chose to merge before the demo on 1 Dec, so the demo's sign-up step needs a real inbox. Mahd has not been asked about the AC-01.1 change yet.

## 8. Integrate

PR #18 merged into `main` with a merge commit, tagged `S16-accepted`; CI on `main` is Gate 4. Migration 009 runs on the production database at the production build and marks existing accounts as confirmed. New dependency: `nodemailer` (approved, D-31). New Vercel variables: `SMTP_USER`, `SMTP_PASS` (Production and Preview).

## 9. Context updated

- `plan.md` v17 (copy in `docs/plan-history/plan-v17.md`).
- PRD v1.4 (AC-01.1).
- `docs/decisions.md` D-31.
- AGENTS.md section 2 (`nodemailer`).
- `architecture.md` identity row.
- `.env.example`.
- Row 19 in `evidence/workflow-evidence-log.md`.
