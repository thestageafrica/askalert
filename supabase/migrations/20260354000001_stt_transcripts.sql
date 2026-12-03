-- Prompt 60: one transcript per media id, and usage metadata for duration and provider.

create table if not exists public.stt_transcripts (
  media_key text primary key,
  transcript text,
  quality text,
  language text,
  duration_seconds numeric,
  provider text,
  error_code text,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.stt_transcripts enable row level security;

drop policy if exists stt_transcripts_service_all on public.stt_transcripts;
create policy stt_transcripts_service_all on public.stt_transcripts
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.stt_transcripts to service_role;

alter table public.usage_events
  add column if not exists meta jsonb not null default '{}'::jsonb;
