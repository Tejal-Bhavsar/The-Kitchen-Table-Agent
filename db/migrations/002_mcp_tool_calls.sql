-- Every call to the HubSpot MCP server (D-036): what was asked, whether it
-- was allowed, and how long it took. Field names only, never values, so
-- this log holds no personal data.
create table mcp_tool_calls (
  id           uuid primary key default gen_random_uuid(),
  tool         text not null,
  contact_id   text,
  outcome      text not null check (outcome in ('ok', 'blocked', 'error')),
  fields       text[] not null default '{}',
  error        text,
  duration_ms  int not null check (duration_ms >= 0),
  created_at   timestamptz not null default now()
);
create index mcp_tool_calls_created_idx on mcp_tool_calls (created_at desc);
create index mcp_tool_calls_blocked_idx on mcp_tool_calls (outcome) where outcome <> 'ok';
