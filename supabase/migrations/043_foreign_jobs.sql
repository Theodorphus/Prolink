begin;

-- Uppdrag från uppdragsgivare utanför Sverige.
--
-- De flesta frilansare på Prolink vill ha svenska uppdrag, och de utländska
-- som kommit in hittills har varit svaga: provuppgifter som kanske inte
-- betalas, orimligt låga budgetar och "work from home"-annonser. Nu anger
-- uppdragsgivaren om hen finns i Sverige eller utomlands när ett publikt
-- uppdrag publiceras. Utländska uppdrag märks i listan och mejlas bara till
-- frilansare som valt att få mejl även om dem. Valet är avstängt från början.

-- 1. Uppgiften på uppdraget. Befintliga uppdrag räknas som svenska, utom de
-- som rättas i 3. Riktade förfrågningar frågar inte och är alltid svenska.
alter table public.jobs add column customer_abroad boolean not null default false;
grant update (customer_abroad) on table public.jobs to authenticated;

-- 2. Frilansarens val, bredvid email_jobs och notification_categories.
alter table public.user_private_profiles add column email_foreign_jobs boolean not null default false;

-- 3. De utländska uppdrag som fanns när frågan infördes (december 2026).
-- Rättas före 4, där en ändring av uppgiften börjar räknas som redigering,
-- och stängda uppdrag får inte redigeras.
update public.jobs set customer_abroad = true where id in (
  '50699916-ddf4-4f87-878c-d15ee14e5f80',
  '9a7780df-ee27-4d0b-8239-02f88d0ba0b0',
  '0543729f-b091-492a-9616-fb77cd3eba66',
  'c7ad88d6-d1d5-4bd4-b367-e82084dab263',
  'ebb4fbc4-3017-4bdd-aa9f-b4f5aa15a4fb'
);

-- 4. Uppgiften är innehåll som plats och arbetsform: den kan bara ändras
-- medan uppdraget är öppet, och uppdraget märks som redigerat. Annars
-- oförändrad från 023.
create or replace function public.track_job_edit() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if (new.title, new.description, new.category, new.budget, new.location, new.work_type, new.customer_abroad)
     is distinct from (old.title, old.description, old.category, old.budget, old.location, old.work_type, old.customer_abroad) then
    -- Ett stängt uppdrag kan ha en accepterad offert, och då är villkoren
    -- redan överenskomna.
    if old.status <> 'open' or old.archived_at is not null then
      raise exception 'Only open requests can be edited' using errcode = '23514';
    end if;
    new.edited_at := now();
  end if;
  return new;
end;
$$;

-- 5. Mejlen om ett nytt uppdrag. Funktionen ersätts i sin helhet och är
-- oförändrad från 041, utom att ett utländskt uppdrag bara köas till dem som
-- valt email_foreign_jobs. Kön kontrollerar samma sak när mejlet skickas, så
-- att en ändring under dygnet innan gratiskonton får det också gäller.
create or replace function public.queue_marketplace_notification() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare j public.jobs; o public.offers; recipient uuid; sender_name text;
begin
  if TG_TABLE_NAME = 'jobs' then
    insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
    select u.id, case when new.requested_provider_id is null then 'job' else 'inquiry' end, case when new.requested_provider_id is null then 'Nytt uppdrag' else 'Ny förfrågan till dig' end,
      new.title, '/jobs/' || new.id, 'job:' || new.id || ':' || u.id
    from public.users u left join public.user_private_profiles p on p.user_id = u.id
    where u.role = 'provider' and u.id <> new.customer_id
      and (new.requested_provider_id = u.id or (new.requested_provider_id is null
        and coalesce(p.email_jobs, true)
        and (coalesce(cardinality(p.notification_categories), 0) = 0 or new.category = any(p.notification_categories))
        and (not new.customer_abroad or coalesce(p.email_foreign_jobs, false))))
    on conflict (dedupe_key) do nothing;
  elsif TG_TABLE_NAME = 'offers' then
    select * into j from public.jobs where id = new.job_id;
    if TG_OP = 'INSERT' then
      if new.status <> 'question' then
        recipient := j.customer_id;
        insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
        values (recipient, 'offer', 'Ny offert', j.title, '/offers/' || new.id, 'offer:' || new.id);
      end if;
    elsif new.status is distinct from old.status then
      if old.status = 'question' and new.status = 'pending' then
        insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
        values (j.customer_id, 'offer', 'Ny offert', j.title, '/offers/' || new.id, 'offer:' || new.id)
        on conflict (dedupe_key) do nothing;
      elsif new.status = 'accepted' then
        insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
        values (new.provider_id, 'accepted', 'Din offert accepterades', j.title, '/offers/' || new.id, 'accepted:' || new.id)
        on conflict (dedupe_key) do nothing;
      elsif new.status = 'rejected' then
        insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
        values (new.provider_id, 'rejected', 'Din offert gick inte vidare', j.title, '/offers/' || new.id, 'rejected:' || new.id)
        on conflict (dedupe_key) do nothing;
      elsif new.status = 'delivered' then
        insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
        values (j.customer_id, 'delivered', 'Leveransen är klar – bekräfta uppdraget', j.title, '/offers/' || new.id, 'delivered:' || new.id)
        on conflict (dedupe_key) do nothing;
      elsif new.status = 'completed' then
        insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
        values (new.provider_id, 'completed', 'Uppdraget är slutfört – lämna ett omdöme', j.title, '/offers/' || new.id, 'completed:' || new.id)
        on conflict (dedupe_key) do nothing;
        insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key,available_at)
        values (j.customer_id, 'review_request', 'Hur gick det? Lämna ett omdöme', j.title, '/offers/' || new.id, 'review_request:' || new.id, now() + interval '1 day')
        on conflict (dedupe_key) do nothing;
      end if;
    end if;
  elsif TG_TABLE_NAME = 'messages' then
    select * into o from public.offers where id = new.offer_id;
    select * into j from public.jobs where id = o.job_id;
    recipient := case when new.sender_id = o.provider_id then j.customer_id else o.provider_id end;
    if o.status = 'question' and recipient = j.customer_id and not exists (
        select 1 from public.messages m where m.offer_id = new.offer_id and m.id <> new.id
      ) then
      insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
      values (recipient, 'question', 'Ny fråga om ditt uppdrag', j.title, '/messages/' || new.offer_id, 'question:' || new.offer_id)
      on conflict (dedupe_key) do nothing;
    elsif coalesce((select email_messages from public.user_private_profiles where user_id = recipient), true)
      and not exists (
        select 1 from public.messages m
        where m.offer_id = new.offer_id and m.id <> new.id and m.sender_id <> recipient
          and m.created_at > coalesce(case when recipient = o.provider_id then o.provider_read_at else o.customer_read_at end, '-infinity'::timestamptz)
      ) then
      insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
      values (recipient, 'message', 'Nya meddelanden på Prolink', j.title, '/messages/' || new.offer_id,
        'message:' || new.offer_id || ':' || recipient || ':' || floor(extract(epoch from now()) / 900)::text)
      on conflict (dedupe_key) do nothing;
    end if;
  end if;
  return new;
end;
$$;

-- 6. Ett stoppat uppdragsmejl som skickas ändå köas efter samma regel.
-- Annars oförändrad från 042.
create or replace function public.review_job_notifications(p_job_id uuid, p_approve boolean) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare j public.jobs; previous text;
begin
  select * into j from public.jobs where id = p_job_id;
  if j.id is null or j.requested_provider_id is not null then return false; end if;
  perform pg_advisory_xact_lock(hashtext('job_notification_review:' || p_job_id));
  select status into previous from public.job_notification_reviews where job_id = p_job_id;

  if not p_approve then
    if previous is not null then return false; end if;
    insert into public.job_notification_reviews(job_id, status) values (p_job_id, 'rejected');
    delete from public.notification_outbox where kind = 'job' and path = '/jobs/' || p_job_id and sent_at is null;
    return true;
  end if;

  if previous = 'approved' then return false; end if;
  insert into public.job_notification_reviews(job_id, status) values (p_job_id, 'approved')
  on conflict (job_id) do update set status = 'approved', reviewed_at = now();
  if previous = 'rejected' then
    insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
    select u.id, 'job', 'Nytt uppdrag', j.title, '/jobs/' || j.id, 'job:' || j.id || ':' || u.id
    from public.users u left join public.user_private_profiles p on p.user_id = u.id
    where u.role = 'provider' and u.id <> j.customer_id
      and coalesce(p.email_jobs, true)
      and (coalesce(cardinality(p.notification_categories), 0) = 0 or j.category = any(p.notification_categories))
      and (not j.customer_abroad or coalesce(p.email_foreign_jobs, false))
    on conflict (dedupe_key) do nothing;
  end if;
  -- attempts = 0: ett mejl som kön redan håller på med, eller som väntar på
  -- ett nytt försök efter ett fel, behåller sin tid.
  update public.notification_outbox set available_at = now()
  where kind = 'job' and path = '/jobs/' || p_job_id and sent_at is null and attempts = 0 and available_at > now();
  return true;
end;
$$;

commit;
