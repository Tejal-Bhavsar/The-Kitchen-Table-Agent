-- Rep alert for Tier A leads (D-068): an internal email to the sales team,
-- written by code from the score. One successful alert per lead, ever.
alter table agent_actions drop constraint agent_actions_kind_check;
alter table agent_actions add constraint agent_actions_kind_check
  check (kind in ('extract_facts', 'draft_reply', 'send_email', 'book_meeting', 'update_hubspot', 'escalate', 'classify_reply', 'rep_alert'));

create unique index agent_actions_alert_once on agent_actions (lead_id) where kind = 'rep_alert' and status = 'done';
