-- Imported vocabulary files often carry antonyms and free-form notes (usage, spelling, extra columns).
alter table public.cards
  add column antonyms text[] not null default '{}',
  add column notes text check (char_length(notes) <= 2000);
