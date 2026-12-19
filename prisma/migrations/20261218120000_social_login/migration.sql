-- Login social (Google e Apple): migration aditiva, sem tocar em tabela existente.
-- Idempotente: reexecutar depois de falha parcial nao quebra.

DO $$ BEGIN
  CREATE TYPE "SocialProvider" AS ENUM ('GOOGLE', 'APPLE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "UserIdentity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "provider_subject" TEXT NOT NULL,
    "email" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserIdentity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SocialLinkChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "provider_subject" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialLinkChallenge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserIdentity_provider_provider_subject_key" ON "UserIdentity"("provider", "provider_subject");
CREATE UNIQUE INDEX IF NOT EXISTS "UserIdentity_userId_provider_key" ON "UserIdentity"("userId", "provider");
CREATE INDEX IF NOT EXISTS "idx_social_link_user" ON "SocialLinkChallenge"("userId");
CREATE INDEX IF NOT EXISTS "idx_social_link_expires" ON "SocialLinkChallenge"("expires_at");

DO $$ BEGIN
  ALTER TABLE "UserIdentity" ADD CONSTRAINT "UserIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "SocialLinkChallenge" ADD CONSTRAINT "SocialLinkChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
