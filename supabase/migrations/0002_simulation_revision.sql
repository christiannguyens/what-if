-- Revision counter for optimistic concurrency.
-- The app updates a row only while `revision` still equals the value it last
-- read, then increments it, so two tabs or devices cannot silently overwrite
-- each other's edits (see src/services/storage/supabaseRepository.ts).

alter table public.simulations
  add column if not exists revision integer not null default 0;
