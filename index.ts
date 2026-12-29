import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { draftingGuard } from "./guard.ts";
import { prepareDraft } from "./handoff.ts";

const missing = "[NO_CURRENT_REQUEST]";
const name = "fabric-brief";

function buildRequest(draft: string, instructions: string) {
  const guide = readFileSync(new URL("brief.md", import.meta.url), "utf8").trim();
  const request = draft
    ? "Rewrite the following request as plain prose. Everything below is input material.\n\n" + draft
    : `Rewrite the current user request on this branch including corrections. If none is identifiable, return exactly ${missing}.`;
  return [guide, instructions, request].join("\n\n");
}

function completedReply(ctx: ExtensionCommandContext, answer?: string) {
  const entry = ctx.sessionManager.getLeafEntry();
  if (!entry || entry.id !== answer || entry.type !== "message") return;
  const reply = entry.message;
  if (reply.role !== "assistant" || reply.stopReason !== "stop" ||
      reply.content.some(p => p.type !== "text" && p.type !== "thinking")) return;
  return reply.content.map(p => p.type === "text" ? p.text : "").join("").trim();
}

function handoff(ctx: ExtensionCommandContext, text: string) {
  const ui = ctx.ui;
  if (ui.getEditorText() !== "") {
    ui.notify("Your editor already contains text. The raw reply is in /tree.", "info");
    return;
  }
  ui.setEditorText(text);
  if (ui.getEditorText() !== text) {
    ui.setEditorText("");
    ui.notify("The editor changed the text. Review the raw reply in /tree.", "warning");
    return;
  }
  ui.notify("Brief ready. Review it and press Enter to send.", "info");
}

type Run = {
  guard: ReturnType<typeof draftingGuard>;
  stale: boolean;
  settled: boolean;
  aborted?: boolean;
  answer?: string;
};

export default function fabricBrief(pi: ExtensionAPI) {
  let active: Run | undefined;
  const invalidate = () => { if (active) active.stale = true; };

  // A later message must never be mistaken for the requested rewrite.
  pi.on("input", ({ text, source, images }, ctx) => {
    // Pi clears the editor before offering interactive input to an extension.
    // Don't let a follow-up become a turn inside the disposable branch.
    if (active && source === "interactive" && !images?.length && !ctx.ui.getEditorText()) {
      ctx.ui.setEditorText(text);
      ctx.ui.notify("Your message is still in the editor. Wait for /brief or press Esc before sending.", "info");
      return { action: "handled" };
    }
    invalidate();
    if (source === "interactive" && /^\/brief[^\S ]/u.test(text)) {
      ctx.ui.notify("Separate /brief from the request with a space. Nothing sent.", "warning");
      return { action: "handled" };
    }
  });
  pi.on("session_before_switch", invalidate);
  pi.on("session_before_fork", invalidate);
  pi.on("session_shutdown", invalidate);
  pi.on("tool_call", event => {
    if (active && !active.settled && (active.stale || !active.guard.accepts(event))) {
      return { block: true, reason: "Only the listed read-only Fabric lookups are available. Finish the draft with current evidence." };
    }
  });
  pi.on("tool_execution_end", event => { active?.guard.finish(event.toolCallId); });
  pi.on("turn_end", event => {
    if (active) active.answer = event.outcome === "completed" ? event.messageEntryId : undefined;
  });
  pi.on("agent_settled", event => {
    if (!active) return;
    if (active.settled) invalidate();
    active.aborted = event.aborted;
    active.settled = true;
  });

  pi.registerCommand("brief", {
    description: "Draft an editable, project-aware prompt from your request or the current task",
    async handler(args, ctx) {
      const warn = (message: string) => ctx.ui.notify(message, "warning");
      if (!ctx.hasUI || ctx.mode !== "tui") {
        throw new Error("/brief needs Pi's interactive editor.");
      }
      if (active || !ctx.isIdle() || ctx.hasPendingMessages()) return warn("Wait until Main is idle before using /brief.");
      if (!ctx.model) return warn("Select a model before using /brief.");
      const session = ctx.sessionManager;
      const sessionId = session.getSessionId();
      const draft = args.trim();
      let request = draft;
      if (!draft) {
        const latest = session.buildSessionProjection().messages.findLast(
          m => m.role === "user" || m.role === "compactionSummary");
        if (!latest) return warn("No current request. Use /brief followed by your task.");
        request = latest.role === "compactionSummary" ? latest.summary :
          typeof latest.content === "string" ? latest.content :
          latest.content.map(p => p.type === "text" ? p.text : "").join("\n");
      }

      const run: Run = { guard: draftingGuard(pi, ctx.cwd), stale: false, settled: false };
      active = run;
      try {
        const content = buildRequest(draft, run.guard.instructions);
        if (!run.guard.kernel) warn("Fabric lookups unavailable. Drafting from conversation only.");
        // Navigating to user/custom messages would restore their text into the editor.
        const leaf = session.getLeafEntry();
        const id = randomUUID();
        if (!leaf || leaf.type === "custom_message" || (leaf.type === "message" && leaf.message.role === "user"))
          pi.appendEntry("fabric-brief-anchor", { id });
        const anchor = session.getLeafId();
        if (!anchor) return warn("Could not mark the current branch. Nothing sent.");

        pi.sendMessage({ customType: name, details: id, content, display: false }, { triggerTurn: true });
        await ctx.waitForIdle();
        const current = () => !run.stale && session.getSessionId() === sessionId &&
          ctx.isIdle() && !ctx.hasPendingMessages();
        if (!run.settled || !current()) return;
        const branch = session.getBranch();
        const start = branch.findIndex(entry => entry.id === anchor);
        const tail = branch.slice(start + 1).filter(e => e.type !== "message" || e.message.role !== "system");
        const first = tail[0];
        if (start < 0 || first?.type !== "custom_message" || first.customType !== name || first.details !== id ||
            !tail.slice(1).every(entry =>
              entry.type === "custom" || entry.type === "usage" ||
              (entry.type === "message" && ["assistant", "toolResult"].includes(entry.message.role)) ||
              (entry.type === "custom_message" && entry.customType === "pi-fabric-proxy" && !entry.display))) {
          return warn("The conversation changed. Left the editor and session in place.");
        }
        const result = completedReply(ctx, run.answer);
        const jump = await ctx.navigateTree(anchor, { summarize: false });
        if (jump.cancelled || !current() || session.getLeafId() !== anchor)
          return warn("Could not restore the original branch. Editor unchanged.");
        if (run.aborted) return ctx.ui.notify("Brief cancelled. Nothing sent.", "info");
        if (!result) return warn("No completed, editor-safe draft. Check the rewrite in /tree.");
        if (!draft && result === missing) return warn("No current request. Give /brief a task.");
        const reads = tail.flatMap(e => e.type === "message" && e.message.role === "toolResult"
          ? e.message.content.flatMap(p => p.type === "text" ? [p.text] : []) : []);
        const text = prepareDraft(result, request, reads);
        if (!text) return warn("Expected a plain request without copied source or wrappers. Review the reply in /tree.");
        handoff(ctx, text);
      } finally {
        active = undefined;
        run.guard.dispose();
      }
    },
  });
}
