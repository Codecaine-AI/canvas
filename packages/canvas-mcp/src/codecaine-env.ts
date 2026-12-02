// Shared Codecaine environment: one private KEY=value file every Codecaine service reads.
// Background services do not inherit the user's shell, so keys live here instead of in .zshrc.
// The file is a Config source behind the process environment: a variable that is set and not empty wins.
import { Config, ConfigProvider, Effect, FileSystem, Path } from 'effect';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The env file: CODECAINE_ENV_FILE overrides the location, for tests and isolated services. */
export const codecaineEnvFile = Config.String('CODECAINE_ENV_FILE').pipe(
 Config.withDefault(join(homedir(), '.config', 'codecaine', 'env')),
);

/** Parse KEY=value lines. Comments, blank lines, malformed lines, and empty values are skipped. */
export function parseCodecaineEnv(text: string): Record<string, string> {
 const out: Record<string, string> = {};
 for (const raw of text.split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  const [, name, rawValue] = match ?? [];
  if (name === undefined || rawValue === undefined) continue;
  let value = rawValue.trim();
  if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
  if (value) out[name] = value;
 }
 return out;
}

/** The file's variables. A missing or unreadable file reads as empty. */
export const readCodecaineEnv = Effect.fn('readCodecaineEnv')(function* (file?: string) {
 const fs = yield* FileSystem.FileSystem;
 const path = yield* Path.Path;
 const at = path.resolve(file ?? (yield* codecaineEnvFile));
 const text = yield* fs.readFileString(at).pipe(Effect.orElseSucceed(() => ''));
 return parseCodecaineEnv(text);
});

/**
 * The process environment, then the env file. An empty variable counts as unset, so the file fills it,
 * as it did when the file was copied into process.env at startup.
 */
export const codecaineEnvProvider = readCodecaineEnv().pipe(
 Effect.map((vars) => ConfigProvider.orElse(ConfigProvider.fromEnv(), ConfigProvider.fromUnknown(vars))),
);

/** Install the process environment plus the env file as the Config source. */
export const CodecaineEnvLive = ConfigProvider.layer(codecaineEnvProvider);
