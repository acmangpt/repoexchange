export const GUEST_CATEGORY_LIMIT = 20;

export async function visibleRepositoryIds(sql, viewer) {
  if (viewer) return null;

  const rows = await sql`
    SELECT id
    FROM (
      SELECT id, row_number() OVER (PARTITION BY category ORDER BY stars DESC, id ASC) AS position
      FROM repositories
    ) ranked
    WHERE position <= ${GUEST_CATEGORY_LIMIT}
  `;
  return rows.map(row => row.id);
}
