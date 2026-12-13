-- The unique constraint rejects ambiguous legacy pairs without modifying either account.
UPDATE "users" SET "phone" = '0' || substr("phone", 4)
WHERE "phone" ~ '^\+84[0-9]{9}$';
