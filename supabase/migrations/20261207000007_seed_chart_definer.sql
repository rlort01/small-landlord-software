-- Signed-in users can't call seed_chart_of_accounts directly, but creating an
-- entity must still seed its chart. The trigger runs as its owner so it can.
alter function public.entities_seed_chart() security definer;
revoke execute on function public.entities_seed_chart() from public, anon, authenticated;
