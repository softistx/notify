import { StoreFailure } from '@softistx/notify';

/**
 * Runs one port method and makes every rejection a `StoreFailure`, with the
 * driver's error as `cause`. An absence never goes through here: it is a value
 * (`null`) the method returns, so no path lets an outage look like one.
 */
export async function run<T>(
	operation: string,
	body: () => Promise<T>,
): Promise<T> {
	try {
		return await body();
	} catch (error) {
		if (error instanceof StoreFailure) throw error;
		throw new StoreFailure(`${operation}: the store could not answer`, {
			cause: error,
		});
	}
}
