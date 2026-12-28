-- Allow pace-based rTSS estimates as a training load source for uploaded
-- activity files. Safe to run more than once.

alter table public.mytempo_activity_files
  drop constraint if exists mytempo_activity_files_training_load_source_check;

alter table public.mytempo_activity_files
  add constraint mytempo_activity_files_training_load_source_check
  check (
    training_load_source is null
    or training_load_source in ('device', 'heart_rate', 'power', 'pace')
  );
