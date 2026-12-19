import { topics, type Report, type ProjectState, type Notes } from "../shared/quality.js";
import { requestJson } from "./api.js";

export const panels = `
<details class="card card-pad qa" id="quality-report">
  <summary class="card-title">Quality report</summary>
  <div data-results aria-live="polite"></div>
</details>
<details class="card card-pad qa" id="project-memory">
  <summary class="card-title">Project memory &amp; limits</summary>
  <div data-memory></div>
</details>
<details class="card card-pad qa" id="quality-mcp">
  <summary class="card-title">Connect an MCP client</summary>
  <div data-access></div>
</details>`;

type Escape = (value: unknown) => string;
const base = "/api/quality";
const post = (data: unknown) => ({ method: "POST", body: JSON.stringify(data) });
const labels = ["Purpose & audience", "Design", "Architecture", "Decisions", "User journeys", "Next steps"];
function message(e: unknown) {
  return e instanceof Error ? e.message : "Could not load quality information";
}

function renderReport(root: HTMLElement, r: Report, esc: Escape) {
  const choices = r.images.map((i) => i.width);
  root.innerHTML = `
    <header><strong class="${r.passed ? "qa-pass" : "qa-fail"}">${r.passed ? "Checks passed" : "Checks failed"}</strong>
      <span>${esc(new Date(r.date).toLocaleString())} · ${esc(r.tree.slice(0, 7))}</span></header>
    ${!r.passed ? `<p class="qa-fail">${esc(r.summary)}</p>` : ""}
    <div class="qa-stats">
      <span><b>${r.pages.length}</b>Page checks</span>
      <span><b>${r.pages.reduce((n, p) => n + p.steps + p.fields, 0)}</b>Interactions</span>
      <span><b>${r.warnings.length}</b>Review notes</span>
    </div>
    ${
      r.images.length
        ? `<div class="qa-widths" aria-label="Select viewport">${choices.map((w) => `<button type="button" data-width="${w}">${w} px</button>`).join("")}</div>
    <div data-comparison></div>`
        : ""
    }
    <details ${r.warnings.length ? "open" : ""}><summary>Review notes · ${r.warnings.length}</summary>
      <ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
      <p>Large visual changes are advisory. The percentage estimates changed areas using a 32 × 32 grid.</p></details>
    <details><summary>Test plan &amp; timings</summary>
      <ul>${r.plan.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
      ${r.pages.map((p) => `<div class="qa-row"><span>${esc(p.path)} · ${p.width}px</span><span>${p.ms} ms · ${Math.round(p.bytes / 1024)} KiB</span></div>`).join("")}
      <p>Local Firefox measurements on fresh SQLite data. Timings vary by server load.</p>
      <pre>${esc(r.summary)}</pre></details>
    <button type="button" class="btn" data-download>Download report</button>`;
  function draw(width: number) {
    const delta = r.visual.find((v) => v.width === width);
    const comparison = root.querySelector<HTMLElement>("[data-comparison]");
    if (!comparison) return;
    const images = [r.before, r.images].map((set, i) => {
      const img = set.find((c) => c.width === width);
      if (!img || !/^[A-Za-z0-9+/=]+$/.test(img.data)) return "";
      const name = i ? "Checked draft" : "Live baseline · " + esc(r.comparedTo.slice(0, 7));
      return `<figure><figcaption>${name}</figcaption><img alt="${name} at ${width}px" src="data:image/jpeg;base64,${img.data}"></figure>`;
    });
    comparison.innerHTML = `<div class="qa-images">${images.join("")}</div>
      <p>${delta ? delta.changed + "% visual change · " : ""}${width}px · Synthetic data</p>`;
    root
      .querySelectorAll<HTMLButtonElement>("[data-width]")
      .forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.width) === width)));
  }
  root
    .querySelectorAll<HTMLButtonElement>("[data-width]")
    .forEach((b) => (b.onclick = () => draw(Number(b.dataset.width))));
  draw(choices.includes(390) ? 390 : choices[0]);
  root.querySelector<HTMLButtonElement>("[data-download]")!.onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }));
    a.download = "aloha-check-" + r.tree.slice(0, 7) + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };
}

export function mountQuality(parent: HTMLElement, esc: Escape) {
  const details = (id: string) => parent.querySelector<HTMLDetailsElement>("#" + id)!;
  const results = parent.querySelector<HTMLElement>("[data-results]")!;
  async function report() {
    results.textContent = "Loading report…";
    try {
      const value = await requestJson<Report | null>(base + "/report");
      if (!value) results.textContent = "Choose Test draft under Release checks to create your first report.";
      else renderReport(results, value, esc);
    } catch (e) {
      results.textContent = message(e);
    }
  }
  const reportPanel = details("quality-report");
  reportPanel.ontoggle = () => {
    if (reportPanel.open) void report();
  };
  const memory = details("project-memory");
  const editor = parent.querySelector<HTMLElement>("[data-memory]")!;
  memory.ontoggle = async () => {
    if (!memory.open || editor.querySelector("form")) return;
    try {
      const { preferences: p, facts, calls } = await requestJson<ProjectState>(base);
      editor.innerHTML = `<p>Studio shares these notes with the AI you choose. Only Studio users can change them. Keep passwords and private customer data out.</p>
        <form>
        ${topics
          .map(
            (key, i) => `<details ${i === 0 ? "open" : ""}><summary>${labels[i]}</summary>
          <label class="field"><span>${key}.md · Your notes</span>
          <textarea class="input" rows="3" maxlength="2000" name="${key}">${esc(p.notes[key])}</textarea></label>
          <p>Observed · ${esc(facts[key] || "No checked changes yet.")}</p></details>`
          )
          .join("")}
        <div class="qa-row">
          <label>Repair attempts<input class="input" name="retries" type="number" min="0" max="2" required value="${p.repairLimit}"></label>
          <label>Daily AI runs<input class="input" name="calls" type="number" min="0" max="1000" required value="${p.dailyCalls}"></label>
        </div>
        <p>${calls} runs today (UTC). Zero allows unlimited runs. Each Studio edit, repair or account screenshot review counts once. Terminal commands and provider billing are separate.</p>
        <label><input name="strict" type="checkbox" ${p.protectFlows ? "checked" : ""}> Block releases that lose controls, routes or existing test steps</label>
        <button type="submit" class="btn btn-primary">Save memory &amp; limits</button>
        <output role="status"></output></form>`;
      const form = editor.querySelector("form")!;
      form.onsubmit = async (event) => {
        event.preventDefault();
        const input = new FormData(form);
        const notes = Object.fromEntries(topics.map((k) => [k, input.get(k)])) as Notes;
        const out = form.querySelector("output")!;
        try {
          const saved = await requestJson<ProjectState>(
            base,
            post({
              revision: p.revision,
              notes,
              repairLimit: Number(input.get("retries")),
              dailyCalls: Number(input.get("calls")),
              protectFlows: input.has("strict")
            })
          );
          p.revision = saved.preferences.revision;
          out.textContent = "Saved for future AI tasks.";
        } catch (e) {
          out.textContent = message(e);
        }
      };
    } catch (e) {
      editor.textContent = message(e);
    }
  };
  const mcp = details("quality-mcp");
  const access = parent.querySelector<HTMLElement>("[data-access]")!;
  mcp.ontoggle = async () => {
    access.replaceChildren();
    if (!mcp.open) return;
    try {
      const state = await requestJson<ProjectState & { mcpRepair: boolean }>(base);
      if (!mcp.open) return;
      access.innerHTML = `<p>Streamable HTTP · Bearer token</p><code>${esc(location.origin)}/_studio/mcp</code>
        <p>Clients can read project notes and reports, and run checks. Reviews may use your AI account and send test screenshots. Keep the token private.</p>
        <label><input type="checkbox" ${state.mcpRepair ? "checked" : ""}> Allow AI repairs while the live version is held</label>
        <div class="qa-widths"><button type="button" class="btn" data-enable>${state.mcp ? "Replace" : "Create"} token</button>
        <button type="button" class="btn" data-revoke ${state.mcp ? "" : "disabled"}>Revoke</button></div>
        <output role="status"></output>`;
      const revoke = access.querySelector<HTMLButtonElement>("[data-revoke]")!;
      const create = access.querySelector<HTMLButtonElement>("[data-enable]")!;
      async function issue(enable: boolean) {
        if (!revoke.disabled && !confirm("Disconnect existing MCP clients?")) return;
        const out = access.querySelector("output")!;
        try {
          const { token } = await requestJson<{ token: string | null }>(
            base + "/mcp",
            post({ enable, allowRepair: access.querySelector("input")!.checked })
          );
          revoke.disabled = !token;
          create.textContent = token ? "Replace token" : "Create token";
          out.textContent = token ? "Copy this token now. It is shown only once." : "Access revoked.";
          if (token) {
            const field = document.createElement("textarea");
            field.readOnly = true;
            field.className = "input";
            field.value = token;
            out.append(field);
            field.select();
          }
        } catch (e) {
          out.textContent = message(e);
        }
      }
      create.onclick = () => issue(true);
      revoke.onclick = () => issue(false);
    } catch (e) {
      access.textContent = message(e);
    }
  };
  return () => {
    if (reportPanel.open) void report();
    else reportPanel.open = true;
    reportPanel.scrollIntoView({ block: "start" });
  };
}
