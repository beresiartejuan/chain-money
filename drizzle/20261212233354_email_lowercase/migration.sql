-- Emails case-insensitive. Paso 1: pasar a minúsculas (trim) los existentes.
-- Si dos cuentas solo difieren en mayúsculas, este UPDATE falla por el
-- UNIQUE de users.email y la migración se aborta SIN borrar ni fusionar nada.
-- Detectar antes con: SELECT lower(trim(email)) e, count(*) FROM users GROUP BY e HAVING count(*) > 1;
UPDATE `users` SET `email` = lower(trim(`email`)) WHERE `email` <> lower(trim(`email`));
--> statement-breakpoint
-- Paso 2: red de seguridad a nivel DB (único sobre lower(email)).
CREATE UNIQUE INDEX `users_email_lower_unique` ON `users` (lower("email"));
