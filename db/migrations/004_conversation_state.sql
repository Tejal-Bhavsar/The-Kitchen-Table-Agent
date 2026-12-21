-- Where each lead's conversation with the agent stands (D-051). Once a lead
-- is handed_off or unsubscribed, the agent never drafts for it again.
alter table leads add column conversation_state text not null default 'active'
  check (conversation_state in ('active', 'booked', 'handed_off', 'unsubscribed', 'closed'));
alter table leads add column conversation_reason text;

-- Escalations to a person are an action kind already; bookings get their own.
alter table agent_actions drop constraint agent_actions_kind_check;
alter table agent_actions add constraint agent_actions_kind_check
  check (kind in ('extract_facts', 'draft_reply', 'send_email', 'book_meeting', 'update_hubspot', 'escalate', 'classify_reply'));

-- One booking per lead, however often a confirmation is approved.
create unique index agent_actions_book_once on agent_actions (lead_id) where kind = 'book_meeting' and status = 'done';
