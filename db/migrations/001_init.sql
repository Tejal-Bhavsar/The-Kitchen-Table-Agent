-- Postgres audit store (D-006).
-- HubSpot stays the system of record for sales. These tables keep what
-- HubSpot is not built for: every webhook, fact, score, agent action and
-- token cost, so any decision the agent made can be explained later.

create extension if not exists pgcrypto;

-- Every webhook we receive. event_id is unique so a retried delivery is
-- recognised and skipped (D-007, idempotency).
create table webhook_events (
  id            uuid primary key default gen_random_uuid(),
  source        text not null check (source in ('hubspot', 'calendar', 'email')),
  event_id      text not null,
  received_at   timestamptz not null default now(),
  payload       jsonb not null,
  status        text not null default 'queued'
                check (status in ('queued', 'processed', 'failed', 'dead_letter', 'skipped')),
  attempts      int not null default 0,
  last_error    text,
  unique (source, event_id)
);

create table leads (
  id                   uuid primary key default gen_random_uuid(),
  hubspot_contact_id   text not null unique,
  source               text not null,
  submitted_at         timestamptz not null,
  first_response_at    timestamptz,
  submission           jsonb not null,          -- LeadSubmission, validated by Zod
  created_at           timestamptz not null default now()
);

-- Seconds from form submission to our first reply: the headline metric.
create view lead_response_times as
  select id, hubspot_contact_id, source,
         extract(epoch from (first_response_at - submitted_at))::int as first_response_seconds
  from leads
  where first_response_at is not null;

-- Facts the model extracted, one row per fact per extraction run (D-003).
create table facts (
  id            uuid primary key default gen_random_uuid(),
  lead_id       uuid not null references leads(id) on delete cascade,
  run_id        uuid not null,
  fact_key      text not null,
  status        text not null check (status in ('known', 'unknown')),
  value         jsonb,
  source        jsonb,
  confidence    numeric(3,2) check (confidence between 0 and 1),
  unknown_reason text,
  model         text not null,
  created_at    timestamptz not null default now(),
  check ((status = 'known' and value is not null and source is not null)
      or (status = 'unknown' and unknown_reason is not null))
);
create index facts_lead_idx on facts (lead_id, created_at desc);

-- Every score, including re-scores after a reply or booking.
create table scores (
  id             uuid primary key default gen_random_uuid(),
  lead_id        uuid not null references leads(id) on delete cascade,
  fit            int not null check (fit between 0 and 100),
  intent         int not null check (intent between 0 and 100),
  tier           text not null check (tier in ('A', 'B', 'C', 'no_fit')),
  reasons        jsonb not null,
  unknown_facts  text[] not null default '{}',
  rules_version  text not null,                -- version from scoring.yaml (D-005)
  trigger        text not null,                -- what caused this score: submission, reply, meeting...
  created_at     timestamptz not null default now()
);
create index scores_lead_idx on scores (lead_id, created_at desc);

-- Everything the agent did or wanted to do, with cost and approval (D-010, D-011).
create table agent_actions (
  id              uuid primary key default gen_random_uuid(),
  lead_id         uuid not null references leads(id) on delete cascade,
  kind            text not null
                  check (kind in ('extract_facts', 'draft_reply', 'send_email', 'book_meeting', 'update_hubspot', 'escalate')),
  status          text not null
                  check (status in ('pending_approval', 'approved', 'rejected', 'done', 'failed', 'blocked_by_guardrail')),
  payload         jsonb not null,
  rationale       text,
  model           text,
  input_tokens    int,
  output_tokens   int,
  cost_usd        numeric(10,6),
  approved_by     text,
  decided_at      timestamptz,
  error           text,
  created_at      timestamptz not null default now()
);
create index agent_actions_lead_idx on agent_actions (lead_id, created_at desc);
create index agent_actions_pending_idx on agent_actions (status) where status = 'pending_approval';

-- The conversation itself, both directions.
create table messages (
  id            uuid primary key default gen_random_uuid(),
  lead_id       uuid not null references leads(id) on delete cascade,
  direction     text not null check (direction in ('inbound', 'outbound')),
  channel       text not null check (channel in ('email', 'sms')),
  body          text not null,
  action_id     uuid references agent_actions(id),
  occurred_at   timestamptz not null default now()
);
create index messages_lead_idx on messages (lead_id, occurred_at);

-- Results of each eval run, so quality is tracked over time.
create table eval_runs (
  id             uuid primary key default gen_random_uuid(),
  suite          text not null,
  git_sha        text,
  rules_version  text,
  prompt_version text,
  passed         int not null,
  failed         int not null,
  details        jsonb not null,
  created_at     timestamptz not null default now()
);
