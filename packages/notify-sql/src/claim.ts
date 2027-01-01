import type { Querier } from './querier';

/**
 * Updates the recipient's notices that match `filter`, and counts them, in one
 * statement. The rows are locked first, always in `seq` order, so two bulk
 * updates never deadlock; one that waited for a lock re-reads the row, so a
 * notice another call took is no longer matched (read committed).
 *
 * `$1` is the partition, `$2` and `$3` the recipient, `$4` the value set;
 * `filter` numbers its own parameters from `$5`.
 */
export async function claim(
	sql: Querier,
	set: string,
	filter: string,
	params: readonly unknown[],
): Promise<number> {
	const [row] = await sql.query<{ count: number }>(
		`with picked as (
			select id from notify_notices
			where partition = $1 and iss = $2 and sub = $3 and ${filter}
			order by seq
			for update
		), changed as (
			update notify_notices n set ${set}
			from picked
			where n.partition = $1 and n.id = picked.id
			returning 1
		)
		select count(*)::int as count from changed`,
		params,
	);
	return row?.count ?? 0;
}
