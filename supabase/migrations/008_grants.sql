-- Ensure the authenticated role has SQL privileges on all public tables, views, sequences, and functions.
-- Row Level Security (RLS) policies still enforce farm isolation and role permissions.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
