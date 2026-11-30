-- Owner: identity. S16 (D-31): a new account confirms its email through an emailed link before it can sign in.
alter table users
  add column email_verified_at timestamptz,
  add column verify_token_hash text,           -- SHA-256 of the emailed token; the token itself is never stored
  add column verify_expires_at timestamptz,    -- 24 hours after the link is sent
  add column verify_sent_at timestamptz;       -- "Send again" works at most once a minute

-- Accounts made before S16 count as confirmed.
update users set email_verified_at = created_at;

create unique index users_verify_token_hash_idx on users (verify_token_hash) where verify_token_hash is not null;
