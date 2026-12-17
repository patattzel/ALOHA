import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firefox } from "playwright-core";
import { accountStatus, buildCliInvocation } from "../src/server/agents/cli-adapters.js";
import { createAlohaPlatform } from "../src/server/index.js";
import { LocalDirectRuntimeBackend } from "../src/server/runtime/launcher.js";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "aloha-account-"));
  const tools = join(root, "tools");
  const home = join(root, "agent-home");
  mkdirSync(join(tools, "bin"), { recursive: true });
  const codex = join(tools, "bin/codex");
  writeFileSync(codex, `#!/bin/sh
set -eu
if env | grep -Eq '^(ANTHROPIC|OPENAI|GEMINI|GOOGLE_GEMINI|CODEX|ALOHA_KERNBOX)_'; then exit 81; fi
if [ "$1" = "logout" ]; then
  echo 'Not logged in' > "$HOME/login"
  exit 0
fi
if [ "$1 $2" = "login --device-auth" ]; then
  echo https://example.invalid/device
  read -r value
  [ "$value" = "fixture" ] && echo 'Logged in using ChatGPT' > "$HOME/login"
  exit 0
fi
if [ "$1 $2" = "login status" ]; then
  cat "$HOME/login" >&2
  exit 0
fi
[ "$1" = exec ]
echo "$@" | grep -q -- '--skip-git-repo-check'
echo "$@" | grep -q -- 'forced_login_method="chatgpt"'
if echo "$@" | grep -q -- '--model'; then exit 82; fi
if [ -e "$HOME/tried" ]; then
  echo "$@" | grep -q 'homepage failed'
  cp "$HOME/original" app.lua
  echo '<h1>Repaired using account</h1>' > views/index.etlua
else
  cp app.lua "$HOME/original"
  touch "$HOME/tried"
  echo 'error("test failure")' > app.lua
fi
echo '{"type":"item.completed","item":{"type":"agent_message","text":"Updated from account"}}'
`, { mode: 0o755 });
  return { root, tools, home };
}

test("CLI account mode distinguishes subscription and API credentials", async () => {
  const { root, tools, home } = setup();
  const runtime = new LocalDirectRuntimeBackend(home);
  try {
    writeFileSync(join(home, "login"), "Logged in using an API key");
    assert.equal((await accountStatus("codex", tools, root, runtime)).authenticated, false);
    writeFileSync(join(tools, "bin/claude"), '#!/bin/sh\ncat "$HOME/status"\n', { mode: 0o755 });
    for (const authMethod of ["api_key", "claude.ai"]) {
      writeFileSync(join(home, "status"), JSON.stringify({ loggedIn: true, authMethod }));
      assert.equal((await accountStatus("claude-code", tools, root, runtime)).authenticated, authMethod === "claude.ai");
    }
    const args = buildCliInvocation({ adapter: "claude-code", binaryPath: "claude", provider: "anthropic",
      prompt: "task", model: "unrelated", account: true }).args;
    assert.ok(!args.includes("--model") && args.includes("acceptEdits"));
  } finally { rmSync(root, { force: true, recursive: true }); }
});

test("ChatGPT session runs edits and retries with no proxy token, then fails closed on logout", async () => {
  const { root, home } = setup();
  const platform = await createAlohaPlatform({ dataDir: root, runDir: join(root, "run"), devAuth: true, studioPort: 0, livePort: 0 });
  try {
    const cfg = platform.eventsDb.getSiteConfig()!;
    cfg.dailyBudgetUsd = 0;
    cfg.publishMode = "turbo";
    cfg.agentConfig.accountAdapter = "codex";
    cfg.agentConfig.autoReviewEnabled = false;
    platform.eventsDb.saveSiteConfig(cfg);
    let tokens = 0;
    platform.llmProxy.mintRunToken = () => { tokens++; throw Error("Unexpected API fallback"); };
    writeFileSync(join(home, "login"), "Logged in using ChatGPT");
    const run = () => platform.orchestrator.enqueueRun({ prompt: "Update heading", trigger: "user-prompt" });
    const done = await run();
    assert.ok(done.ok, done.summary);
    assert.equal(done.summary, "Updated from account");
    assert.equal(done.checkpoint?.agent, "codex");
    assert.equal(done.costUsd, 0);
    assert.match(await (await fetch(platform.liveUrl)).text(), /Repaired using account/);
    assert.equal(existsSync(join(root, "app/repo/login")), false);
    writeFileSync(join(home, "login"), "Not logged in");
    const expired = await run();
    assert.equal(expired.ok, false);
    assert.match(expired.summary, /Sign in to ChatGPT/);
    assert.equal(tokens, 0);
    assert.equal(platform.eventsDb.getSiteConfig()?.publishedCommitSha, done.checkpoint?.sha);
  } finally {
    await platform.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Studio account login returns to setup and persists the selected connection", { skip: !existsSync("dist/web/index.html") }, async () => {
  const { root, home } = setup();
  const platform = await createAlohaPlatform({ dataDir: root, runDir: join(root, "run"), devAuth: true, studioPort: 0, livePort: 0 });
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const login = await page.request.post(platform.studioUrl + "/auth/dev-login", { data: { username: "owner" } });
    assert.equal(login.status(), 200);
    await page.goto(platform.studioUrl + "/_studio/");
    await page.click('[data-ob-adapter="codex"]');
    assert.equal(await page.locator("#ob-api-key").count(), 0);
    await page.click("[data-account-login]");
    await page.waitForSelector('#cli-terminal-url-slot a[href*="example.invalid/device"]');
    await page.fill("#cli-terminal-input", "fixture");
    await page.press("#cli-terminal-input", "Enter");
    await page.waitForFunction(() => document.getElementById("cli-terminal-status")?.textContent === "Stopped");
    await page.click("#btn-term-close");
    await page.waitForSelector("#ob-next-btn:enabled");
    assert.equal(readFileSync(join(home, "login"), "utf8").trim(), "Logged in using ChatGPT");
    await page.click("#ob-skip-btn");
    await page.click('[data-nav-tab="settings"]');
    await page.selectOption("#ai-account", "codex");
    await page.click("#save-ai-account");
    await page.waitForFunction(() => document.body.innerText.includes("Currently using ChatGPT via Codex"));
    assert.equal(platform.eventsDb.getSiteConfig()?.agentConfig.accountAdapter, "codex");
    assert.equal(platform.vault.listSecrets().length, 0);
    await page.click("[data-account-logout]");
    await page.waitForFunction(() => document.body.innerText.includes("Signed out."));
    assert.equal(platform.eventsDb.getSiteConfig()?.agentConfig.accountAdapter, "codex");
    assert.equal(readFileSync(join(home, "login"), "utf8").trim(), "Not logged in");
  } finally {
    await browser.close();
    await platform.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
