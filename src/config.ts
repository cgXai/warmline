/** Stub: the tests come first. */

/** From which context to advise compacting. */
export type Floor = "off" | { readonly tokens: number } | { readonly share: number };

/** The user's floors. */
export interface Floors {
  /** For every model without its own. */
  readonly floor: Floor;
  /** By model. */
  readonly models: ReadonlyMap<string, Floor>;
}

/** No early advice. */
export const OFF: Floors = { floor: "off", models: new Map() };

/** A config file that says something warmline does not understand. */
export class ConfigError extends Error {}

/**
 * Stub.
 * @throws {Error} always
 */
export function configPath(configHome: string | undefined, home: string): string {
  throw new Error(`not implemented ${String(configHome)} ${home}`);
}

/**
 * Stub.
 * @throws {Error} always
 */
export function floorOf(value: unknown): Floor | undefined {
  throw new Error(`not implemented ${String(value)}`);
}

/**
 * Stub.
 * @throws {Error} always
 */
export function parseConfig(text: string): Floors {
  throw new Error(`not implemented ${text}`);
}

/**
 * Stub.
 * @throws {Error} always
 */
export function floorFor(floors: Floors, model: string, trigger: number | undefined): number | undefined {
  throw new Error(`not implemented ${String(floors.floor)} ${model} ${String(trigger)}`);
}
