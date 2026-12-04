CREATE TABLE accounts (
  id UUID PRIMARY KEY,
  username VARCHAR(32) COLLATE "C" UNIQUE NOT NULL,
  email VARCHAR(254) COLLATE "C" UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT accounts_username_canonical CHECK (username ~ '^[a-z0-9_]+$'),
  CONSTRAINT accounts_email_canonical CHECK (
    email = lower(email) AND email ~ '^[!-?A-~]+@[!-?A-~]+$'
  )
);
