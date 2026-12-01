/**
 * How a partition shows in a document: its `_id`, its `partition` field and
 * the filters on any other field. A partition is `null` for the default
 * layout, where every function here is the identity.
 */

export type Partition = string | null;

/** The option the store takes. */
export interface PartitionOption {
	/** Keeps several pools in one database (one per issuer, say). Default: none, the unpartitioned layout. Two partitions never see each other's records. */
	readonly partition?: string;
}

/** The partition an options object names: `null` when the key is absent, a refusal when it is present and not a non-empty string. */
export function partitionOf(
	options: PartitionOption,
	where: string,
): Partition {
	if (typeof options !== 'object' || options === null) {
		throw new TypeError(`${where}: options must be an object`);
	}
	if (!('partition' in options)) return null;
	const { partition } = options;
	if (typeof partition !== 'string' || partition === '') {
		throw new TypeError(`${where}: partition must be a non-empty string`);
	}
	return partition;
}

/** The `_id` to store or look up for a key. */
export function keyOf(partition: Partition, id: string): string {
	return partition === null ? id : JSON.stringify([partition, id]);
}

/** The key behind a stored `_id`. */
export function plainOf(partition: Partition, stored: string): string {
	if (partition === null) return stored;
	const parsed: unknown = JSON.parse(stored);
	if (
		!Array.isArray(parsed) ||
		parsed.length !== 2 ||
		parsed[0] !== partition ||
		typeof parsed[1] !== 'string'
	) {
		throw new Error('a stored _id does not belong to this partition');
	}
	return parsed[1];
}

/** What every filter on a field other than `_id` adds. */
export function where(partition: Partition): { partition?: string } {
	return partition === null ? {} : { partition };
}
