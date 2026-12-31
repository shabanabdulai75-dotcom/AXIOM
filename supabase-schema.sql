-- Axiom optional cloud backup
-- Applied to the axiom Supabase project as migration create_axiom_cloud_state.
-- Each signed-in user can access only their own row through auth.uid().

create table if not exists public.axiom_cloud_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.axiom_cloud_state enable row level security;

drop policy if exists "Users can read own Axiom state" on public.axiom_cloud_state;
create policy "Users can read own Axiom state"
on public.axiom_cloud_state for select to authenticated
using (auth.uid() = user_id);

drop policy if exists "Users can insert own Axiom state" on public.axiom_cloud_state;
create policy "Users can insert own Axiom state"
on public.axiom_cloud_state for insert to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users can update own Axiom state" on public.axiom_cloud_state;
create policy "Users can update own Axiom state"
on public.axiom_cloud_state for update to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete own Axiom state" on public.axiom_cloud_state;
create policy "Users can delete own Axiom state"
on public.axiom_cloud_state for delete to authenticated
using (auth.uid() = user_id);

grant select, insert, update, delete on public.axiom_cloud_state to authenticated;
