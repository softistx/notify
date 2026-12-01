#!/usr/bin/env node
import { WebPushConfigError } from '../keys';
import { main } from './run';

main(process.argv.slice(2)).then(
	(code) => process.exit(code),
	(error: unknown) => {
		const detail =
			error instanceof WebPushConfigError
				? error.problems.join('\n')
				: error instanceof Error
					? error.message
					: 'failed';
		console.error(`push-keys: ${detail}`);
		process.exit(1);
	},
);
