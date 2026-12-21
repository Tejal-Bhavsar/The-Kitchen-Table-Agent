-- One email per approved draft, however often "approve" is clicked or a step
-- is retried (D-048). The send action records which draft it sends.
create unique index agent_actions_send_once on agent_actions ((payload->>'draftId')) where kind = 'send_email';

-- The approval inbox lists drafts newest first.
create index agent_actions_drafts_idx on agent_actions (created_at desc) where kind = 'draft_reply';
