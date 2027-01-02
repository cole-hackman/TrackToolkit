-- Adds the demo usage table (Prisma model DemoVisitor).
--
-- Written by hand in the form `prisma migrate diff` prints, and re-runnable:
-- a second execution is a no-op rather than an error.
--
-- Purely additive: creates one table and one index. It touches no existing
-- table and has no foreign key, because a row is not tied to an account.
--
-- WHERE TO RUN THIS: the **Azure PostgreSQL Flexible Server** database
-- `tracktoolkit` on `tracktoolkit-pg.postgres.database.azure.com`. Not Neon.
--
--   export AZURE_PROD='postgresql://tracktoolkit_admin:<url-encoded pw>@tracktoolkit-pg.postgres.database.azure.com:5432/tracktoolkit?sslmode=require'
--   docker run --rm -v "$PWD/docs/sql:/sql:ro" postgres:17 \
--     psql "$AZURE_PROD" -v ON_ERROR_STOP=1 -f /sql/2027-01-demo-visitors.sql
--
-- (password: Key Vault `tracktoolkit-kv`, secret `postgres-admin-password`.)
--
-- RUN IT BEFORE THE BRANCH MERGES. `main` deploys to App Service on every
-- push, and server/lib/schema-preflight.js refuses to start a build whose
-- tables are missing: merging first takes the site down.

CREATE TABLE IF NOT EXISTS "demo_visitors" (
    "id" TEXT NOT NULL,
    "firstOpenedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "signedIn" BOOLEAN NOT NULL DEFAULT false,
    "toolsOpened" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "toolsRun" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "connectAt" TIMESTAMP(3),
    "loggedInAt" TIMESTAMP(3),
    "newAccount" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "demo_visitors_pkey" PRIMARY KEY ("id")
);

-- The admin Demo tab reads everyone who first opened the demo in a period.
CREATE INDEX IF NOT EXISTS "demo_visitors_firstOpenedAt_idx"
    ON "demo_visitors"("firstOpenedAt");
