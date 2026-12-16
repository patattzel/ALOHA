#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { firefox } from "playwright-core";

// No public listener, Studio session or provider credentials in the page.
const origin = "https://preview.invalid";
const socketPath = process.argv[2] || "/run/aloha/sockets/preview.sock";
const writable = /\/(?:checks\/test|sockets\/preview)\.sock$/.test(socketPath);
const plans = existsSync("ui-checks.json") ? JSON.parse(readFileSync("ui-checks.json", "utf8")) : [{ path: "/" }];
if (!Array.isArray(plans) || !plans.length || plans.length > 10) throw Error("Expected 1–10 UI checks");

async function serve(route) {
  const request = route.request();
  const url = new URL(request.url());
  const methods = writable ? ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] : ["GET", "HEAD"];
  if (url.origin !== origin || !methods.includes(request.method())) return route.abort();
  const body = request.postDataBuffer();
  if (body && body.length > 2 * 1024 * 1024) throw Error("Test request too large");
  const headers = await request.allHeaders();
  const response = await new Promise((resolve, reject) => {
    const req = http.request({
      socketPath, method: request.method(), path: url.pathname + url.search,
      headers: {
        host: url.host, "x-aloha-external-proto": "https", "x-aloha-client-ip": "127.0.0.1",
        ...Object.fromEntries(Object.entries(headers).filter(([key]) =>
          ["accept", "cookie", "content-type", "origin", "x-csrf-token"].includes(key) || key.startsWith("hx-"))),
        ...(body ? { "content-length": body.length } : {})
      },
      signal: AbortSignal.timeout(5000)
    }, resolve);
    req.on("error", reject);
    req.end(body);
  });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response) {
    if ((bytes += chunk.length) > 8 * 1024 * 1024) throw Error("UI check response too large");
    chunks.push(chunk);
  }
  const outgoing = {};
  for (const [key, value] of Object.entries(response.headers)) {
    if (value && !["transfer-encoding", "connection", "content-length"].includes(key)) {
      outgoing[key] = Array.isArray(value) ? value.join("\n") : value;
    }
  }
  await route.fulfill({ status: response.statusCode, headers: outgoing, body: Buffer.concat(chunks) });
}

const browser = await firefox.launch({
  env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: "/tmp" },
  firefoxUserPrefs: { "media.peerconnection.enabled": false }
});
try {
  for (const width of [390, 1366]) {
    for (const plan of plans) {
      if (typeof plan.path !== "string" || !/^\/(?![\/\\])/.test(plan.path)) throw Error("Expected local path");
      const context = await browser.newContext({
        viewport: { width, height: 844 }, serviceWorkers: "block", acceptDownloads: false
      });
      const failures = [];
      await context.routeWebSocket("**/*", ws => ws.close());
      await context.route("**/*", route => serve(route).catch(() => route.abort().catch(() => {})));
      const page = await context.newPage();
      page.setDefaultTimeout(4000);
      page.on("pageerror", err => failures.push(err.name));
      page.on("requestfailed", req => failures.push("Failed " + req.resourceType()));
      page.on("response", res => {
        if (res.status() >= 400) failures.push(res.status() + " " + res.request().resourceType());
      });
      const response = await page.goto(origin + plan.path);
      if (!response?.ok()) throw Error("Page did not load");
      const steps = plan.steps ?? [];
      if (!Array.isArray(steps) || steps.length > 30) throw Error("Expected up to 30 steps");
      for (const step of steps) {
        const expand = value => value.replaceAll("{{width}}", String(width));
        if (step.fill) await page.locator(step.fill).fill(expand(step.value));
        else if (step.click) await page.locator(step.click).click();
        else if (step.visible) await page.locator(step.visible).first().waitFor({ state: "visible" });
        else if (step.text) await page.getByText(expand(step.text)).first().waitFor({ state: "visible" });
        else throw Error("Unknown UI step");
      }
      if (plan.click) await page.locator(plan.click).click();
      await page.locator(plan.visible || "body").first().waitFor({ state: "visible" });
      if (plan.text) await page.getByText(plan.text).first().waitFor({ state: "visible" });
      await page.waitForLoadState("networkidle");
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) failures.push("Horizontal overflow");
      if (failures.length) throw Error(width + "px " + plan.path + " " + failures.join(", "));
      console.log("PASS", width, plan.path);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
