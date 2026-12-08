begin;

-- Admin godkänner uppdragsmejlet innan det går ut.
--
-- Ett publikt uppdrag mejlas till alla frilansare som bevakar kategorin, så
-- ett bluffuppdrag skulle nå alla. Mejlet köas därför först när admin godkänt
-- uppdraget i adminpanelen. Uppdraget syns på /jobs direkt som förut, det är
-- bara mejlet som väntar. En förfrågan till en viss frilansare ('inquiry') går
-- fortfarande direkt, eftersom den bara når en mottagare.
--
-- Dygnsfördröjningen för gratiskonton från 033 stängs av samtidigt, så alla
-- får mejlet när uppdraget godkänts. Funktionen ligger kvar, och regeln slås
-- på igen med
--   create trigger delay_job_notification before insert on public.notification_outbox
--   for each row execute function public.delay_job_notification_for_free();
-- Den räknas då från godkännandet, eftersom mejlen köas först då. Lägg i så
-- fall tillbaka förmånen i PremiumPanel och i Premium-mejlet.

create table public.job_notification_reviews (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.job_notification_reviews enable row level security;
revoke all on public.job_notification_reviews from anon, authenticated;
grant all on public.job_notification_reviews to service_role;
create index job_notification_reviews_pending on public.job_notification_reviews(created_at) where status = 'pending';

drop trigger delay_job_notification on public.notification_outbox;

-- Admins beslut. Mottagarna väljs när mejlet släpps, så att den som
-- registrerat sig eller ändrat sina kategorier medan uppdraget väntade räknas
-- med. Ett stoppat uppdrag kan godkännas i efterhand, om stoppet var fel, men
-- ett godkänt kan inte stoppas: mejlen kan redan ha gått. Returnerar antalet
-- köade mejl, eller null om beslutet inte ändrade något, så att ett
-- dubbelklick inte köar något två gånger.
create function public.review_job_notifications(p_job_id uuid, p_approve boolean) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare queued integer := 0;
begin
  update public.job_notification_reviews
    set status = case when p_approve then 'approved' else 'rejected' end, reviewed_at = now()
    where job_id = p_job_id and (status = 'pending' or (p_approve and status = 'rejected'));
  if not found then return null; end if;
  if p_approve then
    insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
    select u.id, 'job', 'Nytt uppdrag', j.title, '/jobs/' || j.id, 'job:' || j.id || ':' || u.id
    from public.jobs j
    join public.users u on u.role = 'provider' and u.id <> j.customer_id
    left join public.user_private_profiles p on p.user_id = u.id
    where j.id = p_job_id and j.requested_provider_id is null
      and coalesce(p.email_jobs, true)
      and (coalesce(cardinality(p.notification_categories), 0) = 0 or j.category = any(p.notification_categories))
    on conflict (dedupe_key) do nothing;
    get diagnostics queued = row_count;
  end if;
  return queued;
end;
$$;
revoke all on function public.review_job_notifications(uuid, boolean) from public, anon, authenticated;
grant execute on function public.review_job_notifications(uuid, boolean) to service_role;

-- Uppdragsmejl som ligger och väntar på dygnsfördröjningen tas ur kön, och
-- deras uppdrag hamnar bland dem som väntar på godkännande. Den som redan fått
-- mejlet får det inte igen vid godkännandet: den raden, och dess dedupe_key,
-- ligger kvar.
insert into public.job_notification_reviews(job_id, created_at)
select distinct j.id, j.created_at
from public.notification_outbox n join public.jobs j on n.path = '/jobs/' || j.id
where n.kind = 'job' and n.sent_at is null and n.available_at > now()
on conflict (job_id) do nothing;
delete from public.notification_outbox where kind = 'job' and sent_at is null and available_at > now();

-- Som i 041, utom för uppdrag: ett publikt uppdrag får en rad som väntar på
-- godkännande i stället för mejl, och en förfrågan mejlas bara till den
-- frilansare den gäller.
create or replace function public.queue_marketplace_notification() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare j public.jobs; o public.offers; recipient uuid; sender_name text;
begin
  if TG_TABLE_NAME = 'jobs' then
    if new.requested_provider_id is null then
      insert into public.job_notification_reviews(job_id) values (new.id) on conflict (job_id) do nothing;
    else
      insert into public.notification_outbox(recipient_id,kind,subject,body,path,dedupe_key)
      select u.id, 'inquiry', 'Ny förfrågan till dig', new.title, '/jobs/' || new.id, 'job:' || new.id || ':' || u.id
      from public.users u
      where u.id = new.requested_provider_id and u.role = 'provider' and u.id <> new.customer_id
      on conflict (dedupe_key) do nothing;
    end if;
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

commit;
