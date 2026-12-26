import { mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

// The mutation run's tests: all but the source scan, which would refuse the helpers Stryker writes into every module.
export default mergeConfig(base, { test: { exclude: ["test/source.test.ts"] } });
