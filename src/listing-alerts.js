export async function listingAlertPreference(sql, user, enabled) {
  if (!enabled) {
    await sql`DELETE FROM repository_listing_alert_subscriptions WHERE user_id = ${user.id}`;
    return;
  }
  await sql`INSERT INTO repository_listing_alert_subscriptions AS a (user_id, email)
    VALUES (${user.id}, ${user.email})
    ON CONFLICT (user_id) DO UPDATE SET
      email = EXCLUDED.email,
      unsubscribe_token = EXCLUDED.unsubscribe_token,
      listed_through = EXCLUDED.listed_through
    WHERE a.email <> EXCLUDED.email`;
}

export async function enqueueListingAlerts(sql, site) {
  // Each day's first nonempty digest records its cutoff in the same statement
  // as the outbox insert. Listings made later are picked up on the next day.
  await sql`WITH run AS (
      SELECT statement_timestamp() AS cutoff,
        (statement_timestamp() AT TIME ZONE 'Asia/Singapore')::date::text AS day
    ), subscribers AS (
      SELECT a.unsubscribe_token, a.listed_through, run.cutoff, run.day
      FROM repository_listing_alert_subscriptions a CROSS JOIN run
      WHERE a.listed_through < run.cutoff AND NOT EXISTS (
        SELECT 1 FROM repository_alert_outbox o
        WHERE o.subscription = a.unsubscribe_token AND o.kind = 'new_listings' AND o.event_key = run.day
      )
      FOR UPDATE OF a SKIP LOCKED
    ), digests AS (
      SELECT a.unsubscribe_token, a.cutoff, a.day, items.total, items.preview
      FROM subscribers a
      CROSS JOIN LATERAL (
        SELECT max(t.total) AS total,
          string_agg(t.full_name || ' (' || t.category || ')' || E'\n' || ${site} || '/repo/' || t.full_name, E'\n\n'
            ORDER BY t.listed_at DESC, t.id DESC) AS preview
        FROM (
          SELECT id, full_name, category, listed_at, count(*) OVER () AS total
          FROM repositories
          WHERE listed_at > a.listed_through AND listed_at <= a.cutoff
            AND full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'
          ORDER BY listed_at DESC, id DESC
          LIMIT 12
        ) t
      ) items
      WHERE items.total > 0
    ), queued AS (
      INSERT INTO repository_alert_outbox (subscription, kind, event_key, subject, message, event_at)
      SELECT unsubscribe_token, 'new_listings', day,
        CASE WHEN total = 1 THEN '1 new repository on Repo Exchange'
          ELSE total || ' new repositories on Repo Exchange' END,
        CASE WHEN total > 12 THEN 'Here are 12 of the ' || total || ' repositories added since your last update.'
          ELSE 'Here are the latest additions to the Repo Exchange catalogue.' END || E'\n\n' || preview,
        cutoff
      FROM digests ON CONFLICT DO NOTHING
      RETURNING subscription, event_at
    )
    UPDATE repository_listing_alert_subscriptions a SET listed_through = q.event_at
    FROM queued q WHERE a.unsubscribe_token = q.subscription`;
}
