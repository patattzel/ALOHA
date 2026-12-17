import type { Terminal } from "@xterm/xterm";

// Join soft wraps (including long sign-in links) without copying ANSI sequences.
export function terminalText(term: Terminal): string {
  const buffer = term.buffer.active;
  const rows: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = line.translateToString(!buffer.getLine(i + 1)?.isWrapped);
    if (line.isWrapped && rows.length) rows[rows.length - 1] += text;
    else rows.push(text);
  }
  return rows.join("\n").trimEnd();
}

// Safari cannot select individual glyphs on the live xterm renderer. Freeze a
// native, local snapshot so incoming output never moves a selection.
export function showTerminalText(term: Terminal) {
  const dialog = document.createElement("dialog");
  dialog.className = "terminal-reader";
  dialog.setAttribute("aria-label", "Terminal output");
  dialog.innerHTML = `
    <div><strong>Terminal output</strong><button class="btn" type="button" data-done>Done</button></div>
    <p role="status">Hold text to select it. Output may contain private codes.</p>
    <pre tabindex="0" dir="auto"></pre>
    <div><button type="button" class="btn" data-copy>Copy selection</button>
    <button type="button" class="btn btn-primary" data-all>Copy all</button></div>`;
  const pre = dialog.querySelector("pre")!;
  const message = dialog.querySelector("p")!;
  const text = terminalText(term);
  pre.textContent = text;
  const selected = () => {
    const s = window.getSelection();
    return s && pre.contains(s.anchorNode) && pre.contains(s.focusNode) ? s.toString() : "";
  };
  let selection = term.getSelection();
  let lastRange: Range | undefined;
  const track = () => {
    const value = selected();
    if (value) {
      selection = value;
      lastRange = window.getSelection()!.getRangeAt(0).cloneRange();
    }
  };
  const copy = async (all: boolean) => {
    const value = all ? text : selected() || selection;
    if (!value) {
      message.textContent = all ? "No output yet." : "Hold a word, then drag the selection handles.";
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      message.textContent = all ? "Output copied." : "Selection copied.";
    } catch {
      const native = window.getSelection();
      if (all) native?.selectAllChildren(pre);
      else if (lastRange) {
        native?.removeAllRanges();
        native?.addRange(lastRange);
      }
      message.textContent = "Use the system Copy menu on the selected text.";
    }
  };
  document.addEventListener("selectionchange", track);
  dialog.querySelector("[data-copy]")!.addEventListener("pointerdown", track);
  dialog.querySelector("[data-copy]")!.addEventListener("click", () => void copy(false));
  dialog.querySelector("[data-all]")!.addEventListener("click", () => void copy(true));
  dialog.querySelector("[data-done]")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    document.removeEventListener("selectionchange", track);
    dialog.remove();
  }, { once: true });
  document.body.append(dialog);
  term.blur();
  dialog.showModal();
  pre.scrollTop = pre.scrollHeight;
}

export function enableTerminalTouch(term: Terminal, container: HTMLElement) {
  const controller = new AbortController();
  const options = { capture: true, passive: false, signal: controller.signal };
  let y: number | null = null;
  let dragging = false;
  const reset = () => { y = null; dragging = false; };
  container.addEventListener("touchstart", e => {
    reset();
    if (e.touches.length === 1) y = e.touches[0].clientY;
  }, options);
  container.addEventListener("touchmove", e => {
    if (y == null || e.touches.length !== 1) return reset();
    const touch = e.touches[0];
    const delta = y - touch.clientY;
    if (!dragging && Math.abs(delta) < 5) return;
    dragging = true;
    e.preventDefault();
    e.stopPropagation();
    const screen = container.querySelector<HTMLElement>(".xterm-screen");
    const row = (screen?.clientHeight || container.clientHeight) / term.rows || 16;
    const count = Math.trunc(delta / row);
    if (!count) return;
    y -= count * row;
    if (term.buffer.active.type === "alternate") {
      // Let xterm route wheel events to fullscreen programs, like a desktop trackpad.
      screen?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true,
        clientX: touch.clientX, clientY: touch.clientY, deltaY: count * row }));
    } else term.scrollLines(count);
  }, options);
  container.addEventListener("touchend", e => {
    if (dragging) e.preventDefault();
    reset();
  }, options);
  container.addEventListener("touchcancel", reset, options);
  term.loadAddon({ activate() {}, dispose() { controller.abort(); } });
}
