-- Pin search_path on functions flagged by the Supabase security advisor
-- (function_search_path_mutable). Their bodies use only schema-qualified
-- tables or built-in functions, so an empty search_path is safe.
alter function public.plan_door_limit(text) set search_path = '';
alter function public.inspections_touch() set search_path = '';
alter function public.inspection_items_touch() set search_path = '';
alter function private.random_slug() set search_path = '';
alter function private.listing_touch() set search_path = '';
alter function private.random_token() set search_path = '';
