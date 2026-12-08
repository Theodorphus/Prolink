begin;

-- Admin kan skicka ett uppdragsmejl i förtid eller stoppa det.
--
-- Ett publikt uppdrag mejlas som förut: frilansare med Premium får mejlet
-- direkt och övriga ett dygn senare (033). Under det dygnet kan admin läsa
-- uppdraget i adminpanelen och antingen skicka mejlet till alla direkt eller
-- stoppa det, till exempel om uppdraget ser ut som bluff. Gör admin ingenting
-- går mejlet ut när dygnet är slut. Vilka uppdrag som väntar syns av kön själv,
-- så här sparas bara besluten.

create table public.job_notification_reviews (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  status text not null check (status in ('approved', 'rejected')),
  reviewed_at timestamptz not null default now()
);
alter table public.job_notification_reviews enable row level security;
revoke all on public.job_notification_reviews from anon, authenticated;
grant all on public.job_notification_reviews to service_role;

-- Godkänn: mejl som väntar på dygnet skickas direkt. Var mejlet stoppat köas
-- det på nytt till dem som bevakar uppdraget nu, och skickas direkt.
-- Stoppa: mejl som inte gått ut ännu tas bort, även till Premium om kön inte
-- hunnit skicka dem. Ett godkänt mejl kan inte stoppas, det kan redan ha gått.
-- Returnerar om beslutet ändrade något, så att ett dubbelklick inte gör om det.
create function public.review_job_notifications(p_job_id uuid, p_approve boolean) returns boolean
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
    on conflict (dedupe_key) do nothing;
  end if;
  -- attempts = 0: ett mejl som kön redan håller på med, eller som väntar på
  -- ett nytt försök efter ett fel, behåller sin tid.
  update public.notification_outbox set available_at = now()
  where kind = 'job' and path = '/jobs/' || p_job_id and sent_at is null and attempts = 0 and available_at > now();
  return true;
end;
$$;
revoke all on function public.review_job_notifications(uuid, boolean) from public, anon, authenticated;
grant execute on function public.review_job_notifications(uuid, boolean) to service_role;

commit;
