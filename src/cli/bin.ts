#!/usr/bin/env node
/** The entry: wires the real clock, the user's projects folder and the process's streams. */
import { homedir } from "node:os";
import { join } from "node:path";
import { configPath } from "../config.ts";
import { run } from "./run.ts";

process.exitCode = await run(process.argv.slice(2), {
  now: Date.now(),
  projects: join(homedir(), ".claude", "projects"),
  config: configPath(process.env["XDG_CONFIG_HOME"], homedir()),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
});
