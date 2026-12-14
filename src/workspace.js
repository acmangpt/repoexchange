const statuses = new Set(['', 'to_try', 'testing', 'using']);
const collectionLimit = 30;

function validCollectionId(id) {
  return Number.isInteger(id) && id > 0 && id <= 2147483647;
}

export async function workspaceResponse(request, sql, user, json) {
  const userId = user.id;
  if (request.method === 'GET') {
    const [collections, repositories] = await sql.transaction([
      sql`SELECT id, name FROM workspace_collections WHERE user_id = ${userId}
          ORDER BY lower(name), id`,
      sql`WITH membership AS (
            SELECT repository_id, array_agg(collection_id ORDER BY collection_id) AS collection_ids
            FROM workspace_collection_repositories WHERE user_id = ${userId}
            GROUP BY repository_id
          ), tracked AS (
            SELECT repository_id FROM membership
            UNION
            SELECT repository_id FROM user_favorites WHERE user_id = ${userId}
            UNION
            SELECT repository_id FROM workspace_repository_details
            WHERE user_id = ${userId} AND (note <> '' OR status <> '')
          )
          SELECT r.full_name, r.category, r.language, r.stars, r.pushed_at,
            f.repository_id IS NOT NULL AS saved, COALESCE(m.collection_ids, '{}') AS collection_ids,
            COALESCE(d.note, '') AS note, COALESCE(d.status, '') AS status,
            r.stars - (
              SELECT s.stars FROM star_snapshots s WHERE s.repository_id = r.id
                AND s.captured_at <= now() - interval '7 days'
                AND s.captured_at >= now() - interval '9 days'
              ORDER BY s.captured_at DESC LIMIT 1
            ) AS growth_7d
          FROM tracked t JOIN repositories r ON r.id = t.repository_id
          LEFT JOIN user_favorites f ON f.repository_id = r.id AND f.user_id = ${userId}
          LEFT JOIN membership m ON m.repository_id = r.id
          LEFT JOIN workspace_repository_details d ON d.repository_id = r.id AND d.user_id = ${userId}
          ORDER BY f.created_at DESC NULLS LAST, lower(r.full_name)`
    ], { isolationLevel: 'RepeatableRead', readOnly: true });
    return json({ collections, repositories });
  }

  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: 'Invalid workspace request.' }, 400);

  const { action, id } = body;
  if (action === 'create' || action === 'rename') {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 60 || name.includes('\0')) {
      return json({ error: 'Enter a collection name between 1 and 60 characters.' }, 400);
    }
    if (action === 'rename' && !validCollectionId(id)) {
      return json({ error: 'Invalid collection.' }, 400);
    }
    try {
      const rows = action === 'create'
        ? (await sql.transaction([
            sql`SELECT pg_advisory_xact_lock(hashtextextended('workspace-collections:' || ${userId}, 0))`,
            sql`INSERT INTO workspace_collections (user_id, name)
                    SELECT ${userId}, ${name} WHERE
                    (SELECT count(*) FROM workspace_collections WHERE user_id = ${userId}) < ${collectionLimit}
                    RETURNING id`
          ]))[1]
        : await sql`UPDATE workspace_collections SET name = ${name}
                    WHERE user_id = ${userId} AND id = ${id} RETURNING id`;
      if (rows.length) return json({ ok: true, id: rows[0].id });
      return action === 'create'
        ? json({ error: 'You can create up to 30 collections.' }, 409)
        : json({ error: 'Collection not found.' }, 404);
    } catch (error) {
      if (error.code === '23505') return json({ error: 'You already have a collection with that name.' }, 409);
      throw error;
    }
  }

  if (action === 'delete') {
    if (!validCollectionId(id)) return json({ error: 'Invalid collection.' }, 400);
    await sql`DELETE FROM workspace_collections WHERE user_id = ${userId} AND id = ${id}`;
    return json({ ok: true });
  }

  if (action === 'edit') {
    const { name, status, note, collectionIds, shownCollectionIds } = body;
    if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name) ||
        !statuses.has(status) || typeof note !== 'string' || note.length > 1000 || note.includes('\0') ||
        !Array.isArray(collectionIds) || collectionIds.length > collectionLimit || !collectionIds.every(validCollectionId) ||
        !Array.isArray(shownCollectionIds) || shownCollectionIds.length > collectionLimit ||
        !shownCollectionIds.every(validCollectionId) || !collectionIds.every(id => shownCollectionIds.includes(id))) {
      return json({ error: 'Invalid repository details.' }, 400);
    }
    const [repo] = await sql`SELECT id FROM repositories WHERE lower(full_name) = lower(${name}) LIMIT 1`;
    if (!repo) return json({ error: 'Repository not found.' }, 404);

    // The details upsert serializes edits to the same user's repository.
    // Only update memberships in the collections that were shown in the editor.
    await sql.transaction([
      sql`INSERT INTO workspace_repository_details (user_id, repository_id, note, status)
          VALUES (${userId}, ${repo.id}, ${note.trim()}, ${status})
          ON CONFLICT (user_id, repository_id)
          DO UPDATE SET note = EXCLUDED.note, status = EXCLUDED.status`,
      sql`DELETE FROM workspace_collection_repositories
          WHERE user_id = ${userId} AND repository_id = ${repo.id}
          AND collection_id = ANY(${shownCollectionIds}::integer[])
          AND NOT (collection_id = ANY(${collectionIds}::integer[]))`,
      sql`INSERT INTO workspace_collection_repositories (user_id, collection_id, repository_id)
          SELECT user_id, id, ${repo.id}::bigint FROM workspace_collections
          WHERE user_id = ${userId} AND id = ANY(${collectionIds}::integer[])
          ORDER BY workspace_collections.id FOR KEY SHARE
          ON CONFLICT DO NOTHING`
    ]);
    return json({ ok: true });
  }

  return json({ error: 'Unknown workspace action.' }, 400);
}
