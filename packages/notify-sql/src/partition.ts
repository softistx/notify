/**
 * `{ partition }` keeps several pools of notices, preferences and push
 * subscriptions in the same tables, none seeing the others. Every row carries
 * its partition, and the empty string is the store without the option (the
 * option refuses it, so no partition can claim those rows).
 */
export interface PartitionOption {
	readonly partition?: string;
}

/**
 * The partition column's value for the option. `partition` must be a non-empty
 * string when the key is there at all: a value meant but missing (`undefined`,
 * `''`) is a `TypeError`, never the default pool.
 */
export function partitionOf(options: PartitionOption, where: string): string {
	if (typeof options !== 'object' || options === null) {
		throw new TypeError(`${where}: options must be an object`);
	}
	if (!('partition' in options)) return '';
	const value: unknown = options.partition;
	if (typeof value !== 'string' || value === '') {
		throw new TypeError(`${where}: partition must be a non-empty string`);
	}
	return value;
}
