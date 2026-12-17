import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync,
  realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CliAction, CliId, ManagedCli } from "../../shared/types.js";
import type { RuntimeBackend } from "../runtime/launcher.js";
import { CLI_DEFINITIONS, listCliToolStatuses, resolveCliBinary, type CliToolDefinition } from "./cli-adapters.js";
import { latestRelease, preparePackage, stableVersion } from "./cli-packages.js";

interface Build { version: string; binary: string; dir?: string }
interface State {
  version?: string;
  latest?: string;
  checked?: string;
  automatic?: boolean;
  pinned?: string;
  notice?: string;
  deferred?: boolean;
  builds: Build[];
  history: ManagedCli["history"];
}
class DeferredUpdate extends Error {}

interface Options {
  tools: string;
  cwd: string;
  runtime: RuntimeBackend;
  busy: () => boolean;
  latest?: typeof latestRelease;
  prepare?: typeof preparePackage;
}
const DAY = 86400000;
const isNewer = (next: string, current: string) =>
  next.localeCompare(current, "en", { numeric: true }) > 0;

export class CliManager {
  private readonly file: string;
  private readonly bin: string;
  private readonly state: Partial<Record<CliId, State>>;
  private running = false;
  private stopped = false;
  private timer?: NodeJS.Timeout;

  constructor(private readonly opts: Options) {
    this.file = join(opts.tools, "cli-manager.json");
    this.bin = join(opts.tools, "bin");
    mkdirSync(this.bin, { recursive: true, mode: 0o755 });
    this.state = existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {};
  }

  private get(id: CliId): State { return this.state[id] ??= { builds: [], history: [] }; }

  private save(state: State, message?: string) {
    if (message) {
      state.history.unshift({ at: new Date().toISOString(), message });
      state.history.length = Math.min(25, state.history.length);
    }
    const tmp = this.file + ".new";
    writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  list(): ManagedCli[] {
    return listCliToolStatuses(this.opts.tools).map(tool => {
      const s = this.get(tool.id);
      const available = s.builds.filter(b => existsSync(b.binary)).map(b => b.version);
      return { ...tool, version: tool.installed ? s.version : undefined, latest: s.latest, checked: s.checked,
        automatic: !!s.automatic, pinned: s.pinned, notice: s.notice, history: s.history, available,
        previous: available.find(v => v !== s.version) };
    });
  }

  private async probe(command: string, help = false) {
    const run = async (flag: string) => {
      const res = await this.opts.runtime.runShortTask({ command, args: [flag], cwd: this.opts.cwd,
        env: { NO_COLOR: "1", CI: "1" }, timeoutMs: 25000 });
      if (res.exitCode !== 0 || res.timedOut) throw Error("CLI startup check failed.");
      return res.stdout + "\n" + res.stderr;
    };
    const version = (await run("--version")).match(/\b\d{1,6}\.\d{1,6}\.\d{1,6}\b/)?.[0];
    if (!version || (help && !(await run("--help")).trim())) throw Error("Invalid CLI response.");
    return version;
  }

  async inspect() {
    if (this.running) return;
    this.running = true;
    try {
      for (const tool of this.list()) {
        if (!tool.path) continue;
        const s = this.get(tool.id);
        try {
          s.version = await this.probe(tool.path);
          if (s.notice === "Could not read installed version.") delete s.notice;
        }
        catch { s.version = undefined; s.notice = "Could not read installed version."; }
      }
    } finally { this.running = false; }
  }

  private async idle() {
    if (this.opts.busy() || await this.opts.runtime.terminalBusy() || this.stopped || this.opts.busy()) {
      throw new DeferredUpdate("Update deferred. Finish running commands or sign-in sessions and try again.");
    }
  }

  private async activate(tool: CliToolDefinition, s: State, version: string, pin: boolean) {
    await this.idle();
    const target = join(this.bin, tool.binaryName);
    const temp = join(this.bin, ".candidate-" + randomUUID());
    const old = resolveCliBinary(tool.id, this.opts.tools).path;
    let fresh: string | undefined;
    let backup: string | undefined;
    let committed = false;
    const staging = () => {
      const dir = mkdtempSync(join(this.opts.tools, "release-" + tool.binaryName + "-"));
      chmodSync(dir, 0o755);
      return dir;
    };
    try {
      let candidate = s.builds.find(b => b.version === version && existsSync(b.binary));
      if (!candidate) {
        const release = tool.npmPackage ? { version } : await (this.opts.latest ?? latestRelease)(tool);
        if (release.version !== version) throw Error("Version unavailable. Check for updates again.");
        fresh = staging();
        const binary = await (this.opts.prepare ?? preparePackage)(tool, release, fresh);
        rmSync(join(fresh, ".cache"), { force: true, recursive: true });
        candidate = { version, binary, dir: fresh };
      }
      symlinkSync(candidate.binary, temp);
      if (await this.probe(temp, true) !== version) throw Error("The downloaded version failed verification.");
      const before = s.version;
      const saved = s.builds.filter(b => b.version !== version && existsSync(b.binary));
      if (old && before && before !== version && !saved.some(b => b.version === before)) {
        if (old === target && !lstatSync(old).isSymbolicLink()) {
          backup = staging();
          const binary = join(backup, tool.binaryName);
          copyFileSync(old, binary);
          chmodSync(binary, 0o755);
          saved.unshift({ version: before, binary, dir: backup });
        } else saved.unshift({ version: before, binary: realpathSync(old) });
      }
      const builds = [candidate, ...saved.sort((a, b) => Number(b.version === before) - Number(a.version === before))];
      // The previous executable stays usable during the download and both probes.
      await this.idle();
      const original = lstatSync(target, { throwIfNoEntry: false });
      const restore = original?.isSymbolicLink() ? readlinkSync(target) : saved.find(b => b.version === before)?.binary;
      if (original && !restore) throw Error("No safe rollback path. Check the current CLI installation.");
      const snapshot = structuredClone(s);
      renameSync(temp, target);
      try {
        if (realpathSync(target) !== realpathSync(candidate.binary) || await this.probe(target) !== version) {
          throw Error("Activation failed. Previous version restored.");
        }
        s.version = version;
        s.pinned = pin ? version : undefined;
        s.builds = builds.slice(0, 3);
        s.notice = undefined;
        s.deferred = false;
        this.save(s, before ? "Switched " + before + " → " + version : "Installed " + version);
        committed = true;
      } catch (err) {
        if (original && restore) {
          if (backup) renameSync(restore, target);
          else {
            symlinkSync(restore, temp);
            renameSync(temp, target);
          }
        } else rmSync(target, { force: true });
        this.state[tool.id] = snapshot;
        throw err;
      }
      for (const b of builds.slice(3)) {
        if (b.dir && !s.builds.some(kept => kept.dir === b.dir)) {
          try { rmSync(b.dir, { recursive: true, force: true }); } catch { /* retain an in-use build */ }
        }
      }
    } finally {
      rmSync(temp, { force: true });
      if (!committed) for (const dir of [fresh, backup]) if (dir) rmSync(dir, { recursive: true, force: true });
    }
  }

  async act(id: CliId, action: CliAction, value?: unknown, scheduled = false) {
    const tool = CLI_DEFINITIONS.find(t => t.id === id);
    if (!tool) throw Error("Unknown CLI.");
    if (this.running) throw Error("A CLI operation is already running.");
    this.running = true;
    const s = this.get(id);
    try {
      const path = resolveCliBinary(id, this.opts.tools).path;
      if (action === "auto" && typeof value === "boolean") {
        if (value && !path) throw Error("Install this CLI first.");
        s.automatic = value;
        if (s.deferred) { s.deferred = false; s.notice = undefined; }
        return this.save(s, value ? "Automatic updates enabled" : "Automatic updates disabled");
      }
      if (action === "unpin") {
        delete s.pinned;
        s.notice = undefined;
        return this.save(s, "Version unpinned");
      }
      if (action !== "check" && action !== "install" && !path) throw Error("Install this CLI first.");
      if (path) {
        try { s.version = await this.probe(path); }
        catch {
          s.version = undefined;
          if (action !== "rollback" && action !== "select" && action !== "update") throw Error("Could not read installed version. Try a manual update.");
        }
      }
      if ((action === "pin" || (action === "select" && value === s.version)) && s.version) {
        if (path !== join(this.bin, tool.binaryName)) return await this.activate(tool, s, s.version, true);
        s.pinned = s.version;
        s.deferred = false;
        s.notice = undefined;
        return this.save(s, "Pinned " + s.version);
      }
      if (action === "check" || action === "update" || action === "install") {
        if (action === "install" && path) return this.save(s);
        const release = await (this.opts.latest ?? latestRelease)(tool);
        s.latest = release.version;
        s.checked = new Date().toISOString();
        s.notice = undefined;
        s.deferred = false;
        this.save(s);
        if (action === "check" && (!scheduled || !s.automatic || s.pinned || !path)) return;
        if (s.pinned) throw Error("Unpin the version first.");
        if (!s.version || !path || isNewer(s.latest, s.version)) await this.activate(tool, s, s.latest, false);
        return;
      }
      if (action === "select" || action === "rollback") {
        if (s.pinned) throw Error("Unpin the version first.");
        const version = action === "rollback" ? this.list().find(t => t.id === id)?.previous : value;
        if (typeof version !== "string" || !stableVersion.test(version) ||
            (!tool.npmPackage && !s.builds.some(b => b.version === version))) throw Error("Choose an available stable version.");
        await this.activate(tool, s, version, true);
        return;
      }
      throw Error("Invalid CLI action.");
    } catch (err) {
      const current = this.get(id);
      const message = err instanceof Error && !("code" in err) && !err.message.includes("\n")
        ? err.message.slice(0, 180) : "CLI operation failed. Check connectivity and available disk space.";
      current.notice = message;
      current.deferred = err instanceof DeferredUpdate && scheduled;
      this.save(current, message);
      throw Error(message);
    } finally { this.running = false; }
  }

  async daily(now = Date.now()) {
    for (const tool of this.list()) {
      if (this.stopped || this.running || this.opts.busy()) return;
      if (!tool.installed || (tool.checked && now - Date.parse(tool.checked) < DAY &&
          !this.get(tool.id).deferred)) continue;
      try { await this.act(tool.id, "check", undefined, true); } catch { /* surfaced in status and history */ }
    }
  }

  start() {
    this.timer = setInterval(() => void this.daily().catch(() => {}), 15 * 60_000);
    this.timer.unref();
  }

  stop() { this.stopped = true; clearInterval(this.timer); }
}
