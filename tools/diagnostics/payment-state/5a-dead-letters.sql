-- READ-ONLY. Dead-lettered jobs: a count only.
select 'dead_letters' as part, count(*) as total from public.job_dead_letters;
