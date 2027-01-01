import { StoreFailure } from '@softistx/notify';
import { DatabaseError } from '@softistx/sql';

/**
 * PostgreSQL's `detail` quotes row values (an endpoint, a subscription's keys,
 * an address in a notice's data), so the cause keeps the server's message and
 * codes and drops it, along with the driver's own error that holds it.
 */
function safeCause(error: unknown): unknown {
	if (!(error instanceof DatabaseError)) return error;
	const { sqlState, constraint, table, column, columns } = error;
	return new DatabaseError(error.message, {
		sqlState,
		constraint,
		table,
		column,
		columns,
	});
}

/** Runs a store call; whatever it throws comes out as a `StoreFailure`. */
export async function run<T>(
	operation: string,
	body: () => Promise<T>,
): Promise<T> {
	try {
		return await body();
	} catch (error) {
		if (error instanceof StoreFailure) throw error;
		throw new StoreFailure(`${operation}: the store could not answer`, {
			cause: safeCause(error),
		});
	}
}
