-- Install once in a dedicated Supabase project. Safe to run again.
begin;
create table if not exists public.xb_records (
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null check (kind in ('word','history','settings')),
    item_id text not null check (item_id ~ '^[0-9a-f]{64}$'),
    revision bigint not null check (revision > 0),
    payload jsonb check (payload is null or
        (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 524288)),
    primary key (user_id, kind, item_id),
    unique (user_id, revision)
);
create index if not exists xb_incremental on public.xb_records(user_id,kind,revision);
alter table public.xb_records enable row level security;
revoke all on table public.xb_records from public, anon, authenticated;
grant select on public.xb_records to authenticated;
drop policy if exists xb_read_own on public.xb_records;
create policy xb_read_own on public.xb_records for select to authenticated
    using ((select auth.uid()) = user_id);

-- Return the canonical row on success AND on conflict. A client may retry a
-- lost reply without incrementing a counter twice. Null payloads are tombstones.
create or replace function public.xb_apply(p_changes jsonb)
returns setof public.xb_records
language plpgsql security definer set search_path = ''
as $function$
declare
    owner_id uuid := auth.uid();
    item jsonb;
    current_row public.xb_records%rowtype;
    next_payload jsonb;
    last_revision bigint;
    expected bigint;
begin
    if owner_id is null then raise exception 'Sign in required'; end if;
    if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 100 then
        raise exception 'Invalid batch';
    end if;
    -- Assign ordered revisions under a per-user lock. No uncommitted revision
    -- can be skipped by another device moving its pull cursor forward.
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    select coalesce(max(revision),0) into last_revision from public.xb_records where user_id=owner_id;
    for item in select value from jsonb_array_elements(p_changes) loop
        expected := (item->>'base')::bigint;
        if expected is null or expected < 0 or not (item ? 'payload') then raise exception 'Invalid change'; end if;
        select * into current_row from public.xb_records
            where user_id=owner_id and kind=item->>'kind' and item_id=item->>'item_id';
        if not found and expected <> 0 then raise exception 'Unknown revision'; end if;
        if coalesce(current_row.revision,0) = expected then
            next_payload := nullif(item->'payload','null'::jsonb);
            if next_payload is not null and current_row.payload is not null then
                -- A device with context disabled never replaces the context from another device.
                if not (next_payload ? 'page') and current_row.payload ? 'page' then
                    next_payload := next_payload || jsonb_build_object('page',current_row.payload->'page');
                end if;
                if not (next_payload ? 'sentence') and current_row.payload ? 'sentence' then
                    next_payload := next_payload || jsonb_build_object('sentence',current_row.payload->'sentence');
                end if;
            end if;
            if current_row.revision is null or current_row.payload is distinct from next_payload then
                last_revision := last_revision + 1;
                insert into public.xb_records(user_id,kind,item_id,revision,payload)
                    values(owner_id,item->>'kind',item->>'item_id',last_revision,next_payload)
                    on conflict (user_id,kind,item_id) do update
                    set revision=excluded.revision,payload=excluded.payload
                    returning * into current_row;
            end if;
        end if;
        return next current_row;
    end loop;
end;
$function$;
revoke all on function public.xb_apply(jsonb) from public,anon,authenticated;
grant execute on function public.xb_apply(jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
