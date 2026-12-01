import { parseArgs } from 'node:util';
import { CliError, generate, prune, rotate, showPublic } from './commands';

const USAGE = `push-keys: manage the VAPID key file

  push-keys generate --file <path> --subject <mailto:...|https://...>
  push-keys rotate   --file <path>
  push-keys prune    --file <path> --keep <kid>...
  push-keys public   --file <path>

The file is written with mode 0600. Private keys are never printed.`;

/** Run the CLI; resolves to the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
	const { values, positionals } = parseArgs({
		args: [...argv],
		allowPositionals: true,
		options: {
			file: { type: 'string' },
			subject: { type: 'string' },
			keep: { type: 'string', multiple: true },
			help: { type: 'boolean', short: 'h' },
		},
	});
	const [command, ...extra] = positionals;
	if (values.help || !command) {
		console.log(USAGE);
		return values.help ? 0 : 1;
	}
	const io = { out: (line: string) => console.log(line) };
	const file = values.file;
	if (!file) throw new CliError('--file <path> is required');
	if (command !== 'prune' && extra.length > 0)
		throw new CliError(`unexpected argument ${extra[0]}`);
	switch (command) {
		case 'generate':
			if (!values.subject) throw new CliError('--subject is required');
			await generate(file, values.subject, io);
			return 0;
		case 'rotate':
			await rotate(file, io);
			return 0;
		case 'prune': {
			const keep = [...(values.keep ?? []), ...extra];
			if (keep.length === 0) throw new CliError('--keep <kid>... is required');
			await prune(file, keep, io);
			return 0;
		}
		case 'public':
			await showPublic(file, io);
			return 0;
		default:
			throw new CliError(`unknown command ${command}\n${USAGE}`);
	}
}
