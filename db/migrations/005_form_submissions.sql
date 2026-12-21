-- Every calculator form submission, for spam limits and the audit trail (D-057).
-- No personal data: the IP address is kept only as a keyed hash, and the
-- contractor's email is never collected in the demo (D-056).
create table form_submissions (
  id uuid primary key default gen_random_uuid(),
  ip_hash text not null,
  outcome text not null check (outcome in ('pending', 'accepted', 'trapped', 'bad_token', 'too_fast', 'rate_limited', 'daily_limit', 'hubspot_failed')),
  hubspot_contact_id text,
  error text,
  created_at timestamptz not null default now()
);

create index form_submissions_ip_idx on form_submissions (ip_hash, created_at desc);
create index form_submissions_created_idx on form_submissions (created_at desc);
