-- A person's tone labels for the judge's calibration set (step 9, D-061).
-- One label per sample; labelling again replaces it.
create table tone_labels (
  sample_id text primary key check (sample_id ~ '^t[0-9]{2}$'),
  label text not null check (label in ('good', 'bad')),
  note text,
  labelled_by text not null,
  labelled_at timestamptz not null default now()
);
