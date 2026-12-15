-- WHAT IF? simulations table.
-- Each row stores one Simulation document (see src/types/domain.ts) as JSON.
-- Row-level security restricts every operation to the signed-in owner.

create table if not exists public.simulations (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null default '',
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists simulations_user_updated_idx
  on public.simulations (user_id, updated_at desc);

alter table public.simulations enable row level security;

create policy "Owners can read their simulations"
  on public.simulations for select
  using (auth.uid() = user_id);

create policy "Owners can insert their simulations"
  on public.simulations for insert
  with check (auth.uid() = user_id);

create policy "Owners can update their simulations"
  on public.simulations for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Owners can delete their simulations"
  on public.simulations for delete
  using (auth.uid() = user_id);
