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

// Serialized into the page by Playwright. Inspect the actual rendered controls,
// including clipped controls inside a container with no document overflow.
function measureLayout() {
  const errors = new Set();
  const small = [];
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth + 1) errors.add("Horizontal overflow " + root.scrollWidth + "px");
  const controls = document.querySelectorAll(
    'a[href],button,select,textarea,input:not([type=hidden]),[role=button],summary,[contenteditable=true]'
  );
  const label = el => el.localName + (el.id ? "#" + el.id.slice(0, 40) : el.name ? "[name=" + el.name.slice(0, 40) + "]" : "");
  if (controls.length > 1500) errors.add("Too many controls to inspect safely on one page");
  for (const el of [...controls].slice(0, 1500)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
        el.closest("[inert],[aria-hidden=true]") || el.disabled || getComputedStyle(el).pointerEvents === "none") continue;
    const name = label(el);
    const inline = el.matches("a") && el.closest("p,blockquote") && !el.closest("nav");
    let container = el.parentElement;
    let scrollable = false;
    while (container && container !== document.body) {
      const style = getComputedStyle(container);
      const box = container.getBoundingClientRect();
      if (["auto", "scroll"].includes(style.overflowX) && container.scrollWidth > container.clientWidth) scrollable = true;
      if (!scrollable && ["hidden", "clip"].includes(style.overflowX) && (r.right > box.right + 2 || r.left < box.left - 2))
        errors.add(name + " clipped horizontally by " + label(container));
      if (["hidden", "clip"].includes(style.overflowY) && (r.top < box.top - 2 || r.bottom > box.bottom + 2))
        errors.add(name + " clipped vertically by " + label(container));
      container = container.parentElement;
    }
    if (!scrollable && (r.left < -2 || r.right > innerWidth + 2)) errors.add(name + " outside viewport");
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (!inline && !scrollable && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight) {
      const top = document.elementFromPoint(x, y);
      if (top && !el.contains(top) && !top.contains(el) && !Array.from(el.labels ?? []).some(label => label.contains(top))) errors.add(name + " covered by " + label(top));
    }
    if (innerWidth <= 768 && !inline) {
      // Include the associated label in the tappable area of a checkbox/radio.
      const target = el.matches('input[type="checkbox"],input[type="radio"]') && el.labels?.[0]
        ? el.labels[0].getBoundingClientRect() : r;
      const size = Math.min(target.width, target.height);
      const detail = name + " " + Math.round(target.width) + "×" + Math.round(target.height);
      if (size < 44) small.push(detail);
      // WCAG 2.5.8 permits small, well-spaced targets. Reject very small or crowded controls.
      if (size < 18 || (size < 24 && [...controls].some(other => {
        if (other === el || !other.checkVisibility()) return false;
        const b = other.getBoundingClientRect();
        return b.width && b.height && Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)) < 12;
      }))) errors.add("Touch target too small: " + detail);
    }
  }
  const textRects = [];
  for (const el of document.querySelectorAll("h1,h2,h3,p,button,nav a,label")) {
    const style = getComputedStyle(el);
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
        el.closest("[inert],[aria-hidden=true]") || !el.clientWidth) continue;
    // Compare text runs, not entire cards that intentionally contain other elements.
    if (el.matches("h1,h2,h3,p") && textRects.length < 250 && el.textContent.trim()) {
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const box of range.getClientRects()) {
        if (textRects.length >= 250) break;
        if (box.width < 8 || box.height < 8) continue;
        for (const other of textRects) {
          if (other.el === el || el.contains(other.el) || other.el.contains(el)) continue;
          const width = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
          const height = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
          if (width > 8 && height > Math.min(box.height, other.box.height) * 0.45)
            errors.add(label(el) + " text overlaps " + label(other.el));
        }
        textRects.push({ box, el });
      }
    }
    if (style.textOverflow === "ellipsis" || (style.webkitLineClamp && style.webkitLineClamp !== "none")) continue;
    if ((["hidden", "clip"].includes(style.overflowX) && el.scrollWidth > el.clientWidth + 2) ||
        (["hidden", "clip"].includes(style.overflowY) && el.scrollHeight > el.clientHeight + 2)) errors.add(label(el) + " text clipped");
  }
  return { errors: [...errors].slice(0, 8), small: small.slice(0, 4) };
}

const widths = [320, 375, 390, 430, 768, 1366];
const captures = [];
const visual = process.argv[3] === "--review";
const browser = await firefox.launch({
  env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: "/tmp" },
  firefoxUserPrefs: { "media.peerconnection.enabled": false }
});
const manual = existsSync("ui-checks.json");
if (!plans.some(p => p.path === "/")) plans.unshift({ path: "/" });

async function capture(page, width) {
  if (!visual || captures.length >= 10) return;
  for (const quality of [55, 28, 12]) {
    const image = await page.screenshot({ type: "jpeg", quality, animations: "disabled" });
    if (image.length <= 67000) {
      captures.push({ width, data: image.toString("base64") });
      return;
    }
  }
  throw Error("Screenshot too large for visual review");
}

async function audit(width, plan, discover) {
  if (typeof plan.path !== "string" || !/^\/(?![\/\\])/.test(plan.path)) throw Error("Expected local path");
  const context = await browser.newContext({
    viewport: { width, height: width === 320 ? 640 : 844 }, hasTouch: width <= 768,
    reducedMotion: "reduce", serviceWorkers: "block", acceptDownloads: false
  });
  const failures = new Set();
  try {
    await context.routeWebSocket("**/*", ws => ws.close());
    await context.route("**/*", route => serve(route).catch(() => route.abort().catch(() => {})));
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    page.on("pageerror", err => failures.add(err.name));
    page.on("requestfailed", req => failures.add("Failed " + req.resourceType()));
    page.on("response", res => {
      if (res.status() >= 400) failures.add(res.status() + " " + res.request().resourceType());
    });
    const response = await page.goto(origin + plan.path);
    if (!response?.ok()) throw Error("Page did not load");
    const inspect = async () => {
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const layout = await page.evaluate(measureLayout);
      for (const message of layout.errors) failures.add(message);
      if (layout.small.length) console.log("Consider 44px targets", width, layout.small.join(", "));
    };
    await inspect();
    const steps = plan.steps ?? [];
    if (!Array.isArray(steps) || steps.length > 30) throw Error("Expected up to 30 steps");
    const click = async selector => {
      const el = page.locator(selector);
      if (width <= 768) await el.tap();
      else await el.click();
    };
    for (const step of steps) {
      const expand = value => value.replaceAll("{{width}}", String(width));
      if (step.fill) await page.locator(step.fill).fill(expand(step.value));
      else if (step.click) await click(step.click);
      else if (step.visible) await page.locator(step.visible).first().waitFor({ state: "visible" });
      else if (step.text) await page.getByText(expand(step.text)).first().waitFor({ state: "visible" });
      else throw Error("Unknown UI step");
    }
    if (plan.click) await click(plan.click);
    await page.locator(plan.visible || "body").first().waitFor({ state: "visible" });
    if (plan.text) await page.getByText(plan.text).first().waitFor({ state: "visible" });
    if (steps.length || plan.click) await page.waitForLoadState("networkidle");
    else await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await inspect();
    if ((plan.path === "/" && !captures.some(s => s.width === width)) ||
        (width === 390 && captures.length < 7)) await capture(page, width);

    // Exercise ordinary text fields with synthetic values. Only explicit plans
    // submit forms. These contexts have no Studio cookies or live services.
    if (!manual && writable) {
      const fields = page.locator('form input:is(:not([type]),[type=text],[type=search],[type=email]):visible:enabled:not([readonly]),form textarea:visible:enabled:not([readonly])');
      const n = Math.min(3, await fields.count());
      for (let i = 0; i < n; i++) {
        const field = fields.nth(i);
        const value = (await field.getAttribute("type")) === "email" ? "test@example.invalid" : "Example";
        await field.fill(value);
        if (!await field.inputValue()) failures.add("Form field did not accept input");
      }
      if (n) await inspect();
      const menu = page.locator('header button[aria-expanded=false][aria-controls]:visible,nav button[aria-expanded=false][aria-controls]:visible').first();
      if (await menu.count() && await menu.isEnabled() && await menu.evaluate(el => !el.form)) {
        const id = await menu.getAttribute("aria-controls");
        if (width <= 768) await menu.tap();
        else await menu.click();
        await page.waitForFunction(id => document.getElementById(id)?.checkVisibility({ visibilityProperty: true }), id, { timeout: 2500 });
        await inspect();
      }
    }
    if (failures.size) throw Error([...failures].join(", "));
    console.log("PASS", width, plan.path);
    if (discover) return await page.evaluate(() => [...new Set(
      [...document.querySelectorAll('nav a[href],header a[href],[role=navigation] a[href]')]
        .map(a => new URL(a.href, location.href))
        .filter(url => url.origin === location.origin && !url.search && url.pathname !== "/" &&
          !/logout|sign.?out|delete|remove|reset|destroy|unsubscribe/i.test(url.pathname))
        .map(url => url.pathname)
    )].slice(0, 3));
    return [];
  } catch (error) {
    throw Error(width + "px " + plan.path + " " + error.message.slice(0, 850));
  } finally {
    await context.close();
  }
}
try {
  for (const width of widths) {
    const queue = [...plans];
    for (const plan of queue) {
      const links = await audit(width, plan, !manual && plan.path === "/");
      for (const path of links) queue.push({ path });
    }
  }
  if (visual) console.log("ALOHA_IMAGES=" + JSON.stringify(captures));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
