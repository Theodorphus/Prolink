begin;

-- Frågor före offert, del 2 av 2. Statusen 'question' lades till i 040.
--
-- En frilansare kunde bara nå uppdragsgivaren genom att lämna en offert med
-- pris, tid och beskrivning. Den som först behövde förstå omfattningen fick
-- hitta på ett pris eller avstå. Nu kan frilansaren ställa en fråga, som
-- öppnar samma chatt som en offert. När frilansaren sedan lämnar offert blir
-- frågans rad offerten, så att chatthistoriken följer med.
--
-- En fråga är alltså en rad i offers utan pris. Allt som filtrerar på en
-- bestämd status (påminnelser, mejl när uppdraget stängs, accept, redigering,
-- vinnande offert) hoppar redan över den. Chatten, läsmarkörerna, räknaren
-- för olästa och konversationslistan fungerar som för en offert.

-- 1. En fråga har inget pris, ingen tid och ingen beskrivning. Alla andra
-- rader måste ha dem, som tidigare. Längd- och priskontrollerna från 010
-- släpper redan igenom null.
alter table public.offers
  alter column price drop not null,
  alter column timeline drop not null,
  alter column description drop not null,
  add constraint offers_content_unless_question check (
    status = 'question' or (price is not null and timeline is not null and description is not null)
  );

-- 2. Ställ en fråga. Skapar konversationen och dess första meddelande i samma
-- transaktion, så att kunden aldrig ser en tom fråga.
--
-- Policyn för offers släpper bara igenom status 'pending' från klienten, så
-- frågan skapas här. Funktionen kringgår RLS och kontrollerar därför samma
-- villkor som policyn: anroparen är frilansare, uppdraget är synligt för
-- hen, är öppet och tillhör någon annan.
--
-- Finns konversationen redan hamnar meddelandet i den. Det gäller ett nytt
-- försök efter ett förlorat svar (samma p_message_id ger inget nytt meddelande)
-- och en fråga från en flik som öppnades innan offerten skickades.
create function public.ask_question(p_job_id uuid, p_message_id uuid, p_content text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := auth.uid();
  v_content text := btrim(coalesce(p_content, ''));
  v_job public.jobs;
  v_offer_id uuid;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if char_length(v_content) = 0 or char_length(v_content) > 5000 then
    raise exception 'A question needs 1-5000 characters' using errcode = '23514';
  end if;

  select id into v_offer_id from public.offers where job_id = p_job_id and provider_id = v_actor;

  if v_offer_id is null then
    select * into v_job from public.jobs where id = p_job_id;
    if not found
       or (v_job.requested_provider_id is not null and v_job.requested_provider_id <> v_actor)
       or v_job.customer_id = v_actor
       or not exists (select 1 from public.users where id = v_actor and role = 'provider') then
      raise exception 'Not allowed to ask about this request' using errcode = '42501';
    end if;
    if v_job.status <> 'open' or v_job.archived_at is not null then
      raise exception 'Request is no longer open' using errcode = '23514';
    end if;

    insert into public.offers(job_id, provider_id, status)
    values (p_job_id, v_actor, 'question')
    on conflict (job_id, provider_id) do nothing
    returning id into v_offer_id;

    -- En samtidig fråga eller offert hann före.
    if v_offer_id is null then
      select id into v_offer_id from public.offers where job_id = p_job_id and provider_id = v_actor;
    end if;
  end if;

  insert into public.messages(id, offer_id, sender_id, content)
  values (coalesce(p_message_id, gen_random_uuid()), v_offer_id, v_actor, v_content)
  on conflict (id) do nothing;

  return v_offer_id;
end;
$$;
revoke all on function public.ask_question(uuid, uuid, text) from public, anon;
grant execute on function public.ask_question(uuid, uuid, text) to authenticated;

-- 3. Lämna offert på en fråga. Raden får offertens innehåll och blir en
-- vanlig väntande offert.
--
-- created_at sätts om eftersom den betyder "när offerten lämnades" överallt
-- annars: påminnelser om obesvarade offerter, ordningen i kundens lista och
-- läsmarkören när kunden öppnar offerten. customer_read_at nollas, som när en
-- offert redigeras, så att offerten märks som ny för kunden även om hen redan
-- läst frågan. Meddelandena före offerten räknas som lästa när kunden öppnar
-- den (mark_offer_read sätter markören till created_at).
create function public.offer_from_question(
  p_offer_id uuid, p_price numeric, p_price_type public.price_type, p_timeline text, p_description text
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.offers; j public.jobs;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into o from public.offers where id = p_offer_id;
  if not found or o.provider_id <> auth.uid() then
    raise exception 'Only the provider can submit the offer' using errcode = '42501';
  end if;

  -- Samma låsordning som transition_offer: uppdraget först. En samtidig accept
  -- av en annan offert stänger uppdraget och väntar in den här ändringen.
  select * into j from public.jobs where id = o.job_id for update;
  select * into o from public.offers where id = p_offer_id for update;

  -- Redan en offert: ett nytt försök efter ett förlorat svar.
  if o.status <> 'question' then
    return;
  end if;
  if j.status <> 'open' or j.archived_at is not null then
    raise exception 'Request is no longer open' using errcode = '23514';
  end if;
  if not exists (select 1 from public.users where id = auth.uid() and role = 'provider') then
    raise exception 'Only providers can submit offers' using errcode = '42501';
  end if;

  update public.offers
  set price = p_price, price_type = p_price_type, timeline = btrim(p_timeline),
      description = btrim(p_description), status = 'pending', created_at = now(),
      customer_read_at = null
  where id = o.id;
end;
$$;
revoke all on function public.offer_from_question(uuid, numeric, public.price_type, text, text) from public, anon;
grant execute on function public.offer_from_question(uuid, numeric, public.price_type, text, text) to authenticated;

-- 4. Mejlen. Funktionen ersätts i sin helhet; allt är oförändrat från 038
-- utom tre saker:
--  - en ny fråga ger inget "Ny offert"-mejl,
--  - en fråga som blir en offert ger det i stället,
--  - frågans första meddelande ger kunden ett eget mejl om frågan. Det skickas
--    oavsett inställningen för chattmejl, som mejlet om en ny offert: någon
--    vill lämna offert på kundens uppdrag och väntar på svar. Varje frilansare
--    har bara en konversation per uppdrag, så det blir högst ett per frilansare.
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
        and (coalesce(cardinality(p.notification_categories), 0) = 0 or new.category = any(p.notification_categories))))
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

commit;
