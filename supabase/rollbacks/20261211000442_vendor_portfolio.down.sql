-- Down for 20261211000442_vendor_portfolio.sql. Files left in the bucket have to be deleted with the storage tools first; the bucket row stays while it holds any.
drop trigger profiles_portfolio_deleted on public.profiles;
drop function public.portfolio_account_deleted();
drop policy vendor_portfolio_insert on storage.objects;
drop policy vendor_portfolio_select on storage.objects;
drop function public.service_mark_portfolio_purged(uuid[]);
drop function public.service_portfolio_to_purge(integer);
drop function public.admin_portfolio_remove(uuid, text);
drop function public.admin_vendor_portfolio(uuid);
drop function public.portfolio_decide(uuid, text, text);
drop function public.record_portfolio_check(uuid, text, boolean, boolean);
drop function public.can_view_portfolio_file(text);
drop function public.can_upload_portfolio_file(text);
drop function public.vendor_portfolio_page(uuid, integer);
drop function public.portfolio_public(public.vendor_portfolio);
drop function public.portfolio_mine();
drop function public.portfolio_save(jsonb);
drop function public.portfolio_remove(uuid);
drop function public.portfolio_drop(uuid, boolean);
drop function public.portfolio_submit(uuid);
drop function public.portfolio_start(text);
drop function public.portfolio_vendor();
drop table public.vendor_portfolio;
delete from storage.buckets b where b.id = 'vendor-portfolio' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
delete from public.price_settings where grp = 'portfolio';

CREATE OR REPLACE FUNCTION public.admin_media_queue()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(q.item order by q.at) from (
    select a.created_at as at, jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'reason', a.reason, 'from', a.sender_role, 'place', 'chat',
        'source', a.source, 'seconds', a.duration_seconds, 'at', a.created_at, 'thumb', case when public.chat_thumb_visible(a) then a.thumb_path end) as item
      from public.chat_attachments a where a.status in ('review', 'not_scanned') and a.message_id is not null and a.removed_at is null
    union all
    select mm.created_at, jsonb_build_object('id', mm.id, 'kind', 'image', 'status', mm.check_status, 'reason', mm.check_reason, 'from', 'buyer', 'place', 'request',
        'source', 'whatsapp', 'seconds', null, 'at', mm.created_at, 'thumb', mm.thumbnail_path)
      from public.message_media mm where mm.check_status in ('review', 'not_scanned') and mm.status = 'stored'
    order by 1 limit 100) q), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_media_decide(p_id uuid, p_decision text, p_reason text DEFAULT NULL::text, p_transcript text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.chat_attachments;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into a from public.chat_attachments where id = p_id and status in ('review', 'not_scanned') for update;
  if a.id is null then return public.request_photo_decide(p_id, p_decision, p_reason); end if;
  if p_decision = 'rescan' then
    update public.chat_attachments set status = 'scanning', thumb_status = case when thumb_status = 'not_scanned' then 'scanning' else thumb_status end where id = a.id;
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', a.id));
  elsif p_decision = 'approve' then
    -- Nothing the virus scanner has not passed goes out, whoever approves it.
    if a.status <> 'review' then raise exception 'not_scanned' using errcode = '22023'; end if;
    if a.kind = 'voice' and nullif(btrim(coalesce(p_transcript, '')), '') is not null then
      perform public.chat_media_set_transcript(a, p_transcript);
    elsif a.kind = 'voice' and not a.has_transcript and not public.conversation_address_unlocked(a.conversation_id) then
      raise exception 'transcript_required' using errcode = '22023';
    end if;
    perform public.chat_media_deliver(a.id);
  elsif p_decision = 'refuse' then
    if p_reason is null or p_reason not in ('contact_details', 'not_clear', 'chat_rules') then raise exception 'reason_required' using errcode = '22023'; end if;
    perform public.chat_media_refuse(a.id, p_reason);
  else
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  update public.chat_attachments set reviewed_by = auth.uid(), reviewed_at = timezone('utc', now()) where id = a.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_media_' || p_decision, 'chat_attachments', a.id, jsonb_strip_nulls(jsonb_build_object('kind', a.kind, 'was', a.reason, 'reason', p_reason)));
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_photo_thumb(p_id uuid, p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.chat_attachments set thumb_path = p_path, thumb_status = 'clean'
   where id = p_id and removed_at is null and p_path = regexp_replace(storage_path, '\.[a-z0-9]+$', '_small.jpg', 'i');
  if found then return true; end if;
  update public.club_images set thumb_path = p_path
   where id = p_id and removed_at is null and p_path = regexp_replace(storage_path, '\.[a-z0-9]+$', '_small.jpg', 'i');
  if found then return true; end if;
  update public.message_media set thumbnail_path = p_path
   where id = p_id and status = 'stored' and p_path = regexp_replace(storage_path, '\.[a-z0-9]+$', '_small.jpg', 'i');
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_open_media_original(p_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 300); a public.chat_attachments;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into a from public.chat_attachments where id = p_id and removed_at is null and status not in ('pending', 'rejected');
  if a.id is null then return public.request_photo_open(p_id, v_reason); end if;
  if a.status not in ('review', 'not_scanned') and not public.staff_recently_opened_chat(a.conversation_id) then
    raise exception 'open_chat_first' using errcode = '42501';
  end if;
  insert into public.staff_media_opens (attachment_id, staff_id) values (a.id, auth.uid());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_media_original_opened', 'chat_attachments', a.id, jsonb_build_object('kind', a.kind, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'path', a.storage_path);
end;
$function$;
