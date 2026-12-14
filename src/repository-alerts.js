import { enqueueListingAlerts, listingAlertPreference } from './listing-alerts.js';

const site = 'https://repoexchange.web.id';
const sender = 'Repo Exchange <alerts@repoexchange.web.id>';
const validName = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i;
const validUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unbase64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));

function encryptionKey(env) {
  return crypto.subtle.importKey('raw', unbase64(env.ALERTS_ENCRYPTION_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function readKey(sql, env) {
  if (env.RESEND_API_KEY) return env.RESEND_API_KEY;
  if (!env.ALERTS_ENCRYPTION_KEY) return null;
  const [row] = await sql`SELECT encrypted_key FROM repository_alert_provider WHERE id`;
  if (!row) return null;
  const [iv, ciphertext] = row.encrypted_key.split('.');
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unbase64(iv) }, await encryptionKey(env), unbase64(ciphertext));
  return new TextDecoder().decode(plaintext);
}

async function sendMail(key, id, to, subject, text, headers) {
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      body: JSON.stringify({ from: sender, to: [to], subject, text, ...(headers ? { headers } : {}) }),
      signal: AbortSignal.timeout(6000)
    });
    return response.status;
  } catch {
    return 503;
  }
}

export async function alertProvider(request, sql, env, user, json) {
  if (!user.is_admin) return json({ error: 'Administrator access is required.' }, 403);
  const canConnect = !!env.ALERTS_ENCRYPTION_KEY && !env.RESEND_API_KEY;
  if (request.method === 'GET') {
    return json({ connected: !!await readKey(sql, env), can_connect: canConnect, sender });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!canConnect) return json({ error: 'Resend credentials are managed in the site settings.' }, 409);
  const body = await request.json().catch(() => null);
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  if (!/^re_[a-zA-Z0-9_-]{8,200}$/.test(key)) return json({ error: 'Enter a valid Resend API key.' }, 400);

  const status = await sendMail(key, 'repo-exchange-test/' + crypto.randomUUID(), user.email,
    'Repo Exchange alert email test', 'Resend accepted a test from Repo Exchange. Manage repository alerts at ' + site + '/workspace');
  if (status < 200 || status >= 300) {
    const error = status === 401 || status === 403
      ? 'Resend rejected the key or sender. Check Sending access and verify repoexchange.web.id in Resend.'
      : 'Resend did not accept the test email. Check the Resend logs or quota and try again.';
    return json({ error }, 502);
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(env), encoder.encode(key));
  await sql`INSERT INTO repository_alert_provider (id, encrypted_key) VALUES (TRUE, ${base64(iv) + '.' + base64(encrypted)})
            ON CONFLICT (id) DO UPDATE SET encrypted_key = EXCLUDED.encrypted_key`;
  return json({ connected: true });
}

export async function memberAlerts(request, sql, env, user, json) {
  if (request.method === 'GET') {
    const [provider] = await sql`SELECT EXISTS (SELECT 1 FROM repository_alert_provider WHERE id) AS connected`;
    const alerts = await sql`SELECT r.full_name, a.release_since IS NOT NULL AS releases, a.star_target, r.stars
      FROM repository_alert_subscriptions a JOIN repositories r ON r.id = a.repository_id
      WHERE a.user_id = ${user.id} AND a.email = ${user.email}
      ORDER BY lower(r.full_name)`;
    const [listings] = await sql`SELECT EXISTS (
      SELECT 1 FROM repository_listing_alert_subscriptions WHERE user_id = ${user.id} AND email = ${user.email}
    ) AS enabled`;
    return json({ connected: !!env.RESEND_API_KEY || (!!env.ALERTS_ENCRYPTION_KEY && provider.connected), alerts, new_listings: listings.enabled });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const body = await request.json().catch(() => null);
  if (body?.type === 'new_listings') {
    if (typeof body.enabled !== 'boolean') return json({ error: 'Invalid alert preference.' }, 400);
    if (body.enabled && (!user.email || !await readKey(sql, env))) {
      return json({ error: 'Email alerts are unavailable right now.' }, 503);
    }
    await listingAlertPreference(sql, user, body.enabled);
    return json({ ok: true });
  }
  if (!body || typeof body.name !== 'string' || !validName.test(body.name) || typeof body.releases !== 'boolean' ||
      (body.star_target !== null && (!Number.isInteger(body.star_target) || body.star_target < 1 || body.star_target > 2147483647))) {
    return json({ error: 'Enter a valid release preference and whole-number star target.' }, 400);
  }
  const [repo] = await sql`SELECT id FROM repositories WHERE lower(full_name) = lower(${body.name})`;
  if (!repo) return json({ error: 'Repository not found.' }, 404);
  if (!body.releases && body.star_target === null) {
    await sql`DELETE FROM repository_alert_subscriptions WHERE user_id = ${user.id} AND repository_id = ${repo.id}`;
    return json({ ok: true });
  }
  if (!user.email || !await readKey(sql, env)) return json({ error: 'Email alerts are unavailable right now.' }, 503);
  const target = body.star_target;
  const [saved] = await sql`INSERT INTO repository_alert_subscriptions AS a
      (user_id, repository_id, email, release_since, star_target)
    SELECT ${user.id}, r.id, ${user.email}, CASE WHEN ${body.releases} THEN now() END, ${target}::integer
    FROM repositories r WHERE r.id = ${repo.id}
      AND (${target}::integer IS NULL OR ${target}::integer > r.stars OR EXISTS (
        SELECT 1 FROM repository_alert_subscriptions previous WHERE previous.user_id = ${user.id}
          AND previous.repository_id = r.id AND previous.email = ${user.email} AND previous.star_target = ${target}::integer
      ))
    ON CONFLICT (user_id, repository_id) DO UPDATE
      SET email = EXCLUDED.email,
          release_since = CASE WHEN EXCLUDED.release_since IS NOT NULL AND a.email = EXCLUDED.email
            THEN COALESCE(a.release_since, EXCLUDED.release_since) ELSE EXCLUDED.release_since END,
          star_target = EXCLUDED.star_target,
          unsubscribe_token = CASE WHEN a.email = EXCLUDED.email THEN a.unsubscribe_token ELSE EXCLUDED.unsubscribe_token END
    RETURNING repository_id`;
  if (!saved) return json({ error: 'Choose a target above the current GitHub star count.' }, 400);
  return json({ ok: true });
}

export async function unsubscribeAlert(request, sql) {
  const token = new URL(request.url).pathname.split('/').at(-1);
  if (!validUUID.test(token)) return new Response('Invalid unsubscribe link.', { status: 400 });
  const post = request.method === 'POST';
  if (!post && request.method !== 'GET') return new Response(null, { status: 405 });
  const listing = new URL(request.url).pathname.startsWith('/api/alerts/unsubscribe/listings/');
  if (post) {
    if (listing) await sql`DELETE FROM repository_listing_alert_subscriptions WHERE unsubscribe_token = ${token}::uuid`;
    else await sql`DELETE FROM repository_alert_subscriptions WHERE unsubscribe_token = ${token}::uuid`;
  }
  const alertType = listing ? 'new repository listing alerts' : 'email alerts for this repository';
  const content = post
    ? '<p>Repository alerts have been turned off for this subscription.</p><p><a href="/workspace">Go to My Workspace</a></p>'
    : '<p>Turn off ' + alertType + '.</p><form method="post"><button>Unsubscribe</button></form>';
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Repo Exchange alerts</title><main><h1>Repo Exchange alerts</h1>' + content + '</main></html>', {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' }
  });
}

async function enqueueAlerts(sql) {
  await sql`INSERT INTO repository_alert_outbox (subscription, kind, event_key, subject, message)
    SELECT a.unsubscribe_token, 'milestone', a.star_target::text, r.full_name || ' reached your GitHub star target',
      r.full_name || ' reached ' || a.star_target || ' GitHub stars. Latest count: ' || r.stars || '.'
    FROM repository_alert_subscriptions a
    JOIN repositories r ON r.id = a.repository_id
    WHERE a.star_target <= r.stars
    ON CONFLICT DO NOTHING`;

  await sql`WITH releases AS (
    SELECT a.unsubscribe_token, r.full_name, left(d.latest_release->>'tag', 200) AS tag,
      CASE WHEN pg_input_is_valid(d.latest_release->>'published_at', 'timestamptz')
        THEN (d.latest_release->>'published_at')::timestamptz END AS published_at, a.release_since
    FROM repository_alert_subscriptions a
    JOIN repositories r ON r.id = a.repository_id
    JOIN repository_details d ON d.repository_id = r.id
    WHERE a.release_since IS NOT NULL AND d.latest_release->>'tag' <> ''
  )
  INSERT INTO repository_alert_outbox (subscription, kind, event_key, subject, message, event_at)
    SELECT unsubscribe_token, 'release', tag || '/' || extract(epoch FROM published_at),
      full_name || ' published a new GitHub release', full_name || ' published ' || tag || '.', published_at
    FROM releases WHERE published_at >= release_since AND published_at <= now()
    ON CONFLICT DO NOTHING`;
}

export async function dispatchAlerts(request, sql, env, json) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
  if (!validUUID.test(token)) return json({ error: 'Valid dispatch authorization required.' }, 401);
  const [authorized] = await sql`DELETE FROM repository_alert_job_tokens
    WHERE token_hash = sha256(convert_to(${token}, 'UTF8')) AND expires_at > now() RETURNING expires_at`;
  if (!authorized) return json({ error: 'Valid dispatch authorization required.' }, 401);
  const key = await readKey(sql, env);
  if (!key) return json({ connected: false, accepted: 0, failed: 0, more: false });
  await enqueueAlerts(sql);
  await enqueueListingAlerts(sql, site);

  let accepted = 0;
  let failed = 0;
  let providerStatus = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const rows = await sql`WITH candidate AS (
      SELECT o.id, u.email, o.subscription AS unsubscribe_token, o.kind, r.full_name
      FROM repository_alert_outbox o
      LEFT JOIN repository_alert_subscriptions a
        ON o.kind <> 'new_listings' AND a.unsubscribe_token = o.subscription
      LEFT JOIN repository_listing_alert_subscriptions listing
        ON o.kind = 'new_listings' AND listing.unsubscribe_token = o.subscription
      LEFT JOIN repositories r ON r.id = a.repository_id
      JOIN neon_auth."user" u ON u.id::text = COALESCE(a.user_id, listing.user_id)
        AND u.email = COALESCE(a.email, listing.email)
      WHERE o.accepted_at IS NULL AND o.retry_at <= now()
        AND (o.attempted_at IS NULL OR o.attempted_at > now() - interval '23 hours')
        AND o.created_at > now() - interval '7 days'
        AND u."emailVerified" AND u.banned IS NOT TRUE
        AND ((o.kind = 'release' AND a.release_since <= o.event_at)
          OR (o.kind = 'milestone' AND a.star_target::text = o.event_key)
          OR (o.kind = 'new_listings' AND listing.unsubscribe_token IS NOT NULL))
      ORDER BY o.retry_at, o.created_at, o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE repository_alert_outbox o
    SET attempted_at = COALESCE(o.attempted_at, now()), retry_at = now() + interval '2 minutes'
    FROM candidate c WHERE o.id = c.id
    RETURNING o.id, o.subject, o.message, c.email, c.unsubscribe_token, c.kind, c.full_name`;
    const [item] = rows;
    if (!item) return json({ connected: true, accepted, failed, provider_status: providerStatus, more: false });
    const settings = site + '/workspace';
    const listings = item.kind === 'new_listings';
    const unsubscribe = site + '/api/alerts/unsubscribe/' + (listings ? 'listings/' : '') + item.unsubscribe_token;
    const repoLink = listings
      ? 'See all new listings: ' + site + '/?view=new-listings'
      : 'Repository: ' + site + '/repo/' + item.full_name.split('/').map(encodeURIComponent).join('/');
    const status = await sendMail(key, 'repository-alert/' + item.id, item.email, item.subject,
      [item.message, repoLink, 'Manage your alerts: ' + settings, 'Unsubscribe: ' + unsubscribe].join('\n\n'),
      { 'List-Unsubscribe': '<' + unsubscribe + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    if (status < 200 || status >= 300) {
      failed++;
      providerStatus = status;
      // Stop when provider authorization, availability, or rate limits need attention.
      if ([401, 403, 429].includes(status) || status >= 500) {
        return json({ connected: true, accepted, failed, provider_status: providerStatus, more: false });
      }
    } else {
      await sql`UPDATE repository_alert_outbox SET accepted_at = now() WHERE id = ${item.id}::uuid`;
      accepted++;
    }
    if (attempt < 11) await new Promise(resolve => setTimeout(resolve, 550));
  }
  return json({ connected: true, accepted, failed, provider_status: providerStatus, more: true });
}
