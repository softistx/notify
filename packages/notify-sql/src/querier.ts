/**
 * The part of `@softistx/sql`'s `Db` and `Tx` this package uses, so a `Db` of
 * any schema is accepted.
 */
export interface Querier {
	query<T = Record<string, unknown>>(
		text: string,
		params?: readonly unknown[],
	): Promise<T[]>;
}

export interface Database extends Querier {
	transaction<T>(body: (tx: Querier) => Promise<T>): Promise<T>;
}

/**
 * PostgreSQL's `text` cannot hold U+0000, so no stored id does: a lookup by
 * such a value matches nothing rather than fail.
 */
export function storable(value: string): boolean {
	return !value.includes('\0');
}
