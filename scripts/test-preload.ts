// Bun loads the root `.env` into tests too. Without the real database's URL,
// a test can only reach the in-memory one from `@newcode/db/testing`.
delete process.env.DATABASE_URL;
