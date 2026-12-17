import { readFileSync } from "node:fs";

export const STUDIO_VERSION: string = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8")
).version;
