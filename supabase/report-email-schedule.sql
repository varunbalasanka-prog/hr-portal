-- Daily report email timers (run once in the Supabase SQL editor AFTER 0044; not a numbered migration because the
-- secret must never be in git). Replace PASTE_SECRET with the REPORT_EMAIL_SECRET value set in Vercel.
select vault.create_secret('PASTE_SECRET', 'report_email_secret', 'Bearer token for /api/report-emails');

-- 8:00 am IST = 02:30 UTC; 9:00 pm IST = 15:30 UTC.
select cron.schedule('report-emails-morning', '30 2 * * *', $$
  select net.http_get(
    url := 'https://hr.balasanka.in/api/report-emails?slot=morning',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'report_email_secret')),
    timeout_milliseconds := 120000)
$$);
select cron.schedule('report-emails-evening', '30 15 * * *', $$
  select net.http_get(
    url := 'https://hr.balasanka.in/api/report-emails?slot=evening',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'report_email_secret')),
    timeout_milliseconds := 120000)
$$);
