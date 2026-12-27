/** The user's own settings: from which context to advise compacting. Read from warmline's config file, never written. */

import { isAbsolute, join } from "node:path";
import { isPriced, nameOf } from "./prices.ts";

/** From which context to advise compacting: never, a number of tokens, or a share of the session's automatic trigger. */
export type Floor = "off" | { readonly tokens: number } | { readonly share: number };

/** The user's floors. */
export interface Floors {
  /** For every model without its own. */
  readonly floor: Floor;
  /** By model, as the price table names it. */
  readonly models: ReadonlyMap<string, Floor>;
}

/** The default: no early advice. */
export const OFF: Floors = { floor: "off", models: new Map() };

/** What a floor can be, for the error messages. */
export const FORMS = '"off", a number of tokens, or a percentage up to "100%"';

/** A share, as the user writes it. */
const SHARE = /^(\d+(?:\.\d+)?)%$/;

/** A config file that says something warmline does not understand: it stops, rather than give advice the user did not ask for. */
export class ConfigError extends Error {}

/** Where the config file is: under XDG_CONFIG_HOME when that is an absolute path, or else in ~/.config. */
export function configPath(configHome: string | undefined, home: string): string {
  const base = configHome !== undefined && isAbsolute(configHome) ? configHome : join(home, ".config");
  return join(base, "warmline", "config.json");
}

/** The floor a value stands for, or undefined when it has none of the three forms. */
export function floorOf(value: unknown): Floor | undefined {
  if (value === "off") return "off";
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? { tokens: value } : undefined;
  if (typeof value !== "string") return undefined;
  const share = Number(SHARE.exec(value)?.[1]) / 100;
  return share <= 1 ? { share } : undefined;
}

/**
 * The floor under that key.
 * @throws {ConfigError} when it has none of the three forms
 */
function floorAt(key: string, value: unknown): Floor {
  const floor = floorOf(value);
  if (floor === undefined) throw new ConfigError(`"${key}" takes ${FORMS}`);
  return floor;
}

/**
 * An object's entries.
 * @throws {ConfigError} when the value is no object
 */
function entriesOf(what: string, value: unknown): [string, unknown][] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ConfigError(`${what} must hold an object`);
  return Object.entries(value);
}

/**
 * The floors by model.
 * @throws {ConfigError} on a model the price table does not hold, or a wrong floor
 */
function modelsOf(value: unknown): Map<string, Floor> {
  return new Map(
    entriesOf('"models"', value).map(([name, floor]) => {
      if (!isPriced(name)) throw new ConfigError(`no model "${name}" in the price table`);
      return [name, floorAt(name, floor)];
    }),
  );
}

/**
 * Parses text as JSON.
 * @throws {ConfigError} when it is not
 */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ConfigError("it is not JSON");
  }
}

/**
 * The floors a config file sets.
 * @throws {ConfigError} on anything it does not understand
 */
export function parseConfig(text: string): Floors {
  let { floor, models } = OFF;
  for (const [key, value] of entriesOf("it", jsonOf(text))) {
    if (key === "floor") floor = floorAt(key, value);
    else if (key === "models") models = modelsOf(value);
    else throw new ConfigError(`unknown key "${key}"`);
  }
  return { floor, models };
}

/** Whether no session can get early advice. */
export function isOff({ floor, models }: Floors): boolean {
  return [floor, ...models.values()].every((one) => one === "off");
}

/** The floor of a session in tokens, from its model's string and its automatic trigger, or undefined for none. */
export function floorFor({ floor, models }: Floors, model: string, trigger: number | undefined): number | undefined {
  const name = nameOf(model);
  const own = (name === undefined ? undefined : models.get(name)) ?? floor;
  if (own === "off") return undefined;
  if ("tokens" in own) return own.tokens;
  return trigger === undefined ? undefined : own.share * trigger;
}
