/** A refusal the CLI reports on stderr with a non-zero exit. */
export class CliError extends Error {
	override readonly name = 'CliError';
}
