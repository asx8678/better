import test from "node:test";
import assert from "node:assert/strict";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import fabricBrief from "../index.ts";

// Exercise the command boundary independently of provider timing.
async function scenario(opts: {
  reply?: string; editor?: string; inject?: string; aborted?: boolean; cancelled?: boolean;
  stale?: boolean; busy?: boolean; args?: string; unrelated?: boolean; finish?: string;
} = {}) {
  const events: Record<string, (event: any, ctx?: unknown) => any> = {};
  const notices: string[] = [];
  const branch: any[] = [{ id: "base", type: "message", message: { role: "assistant" } }];
  const sent: string[] = [];
  let handler!: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
  let jumps = 0;
  let editor = opts.editor ?? "";
  const pi = {
    on(key: string, fn: any) { events[key] = fn; },
    registerCommand(key: string, command: any) {
      assert.equal(key, "brief");
      handler = command.handler;
    },
    getActiveTools: () => [],
    sendMessage(request: any, options: any) {
      assert.deepEqual(options, { triggerTurn: true });
      sent.push(request.content);
      branch.push({ ...request, id: "request", type: "custom_message" });
    },
    sendUserMessage() { assert.fail("Draft was automatically submitted"); },
  } as unknown as ExtensionAPI;
  fabricBrief(pi);
  const ctx = {
    hasUI: true, mode: "tui", model: {}, cwd: process.cwd(),
    ui: {
      getEditorText: () => editor, setEditorText: (text: string) => { editor = text; },
      notify: (message: string) => notices.push(message),
    },
    isIdle: () => !opts.busy, hasPendingMessages: () => false,
    sessionManager: {
      getLeafEntry: () => branch.at(-1), getLeafId: () => branch.at(-1).id,
      getSessionId: () => "session", getBranch: () => branch,
      buildSessionProjection: () => ({messages: []}),
    },
    async waitForIdle() {
      assert.ok(events.tool_call({toolName: "bash", input: {command: "never"}}).block);
      if (opts.stale) events.session_shutdown({});
      if (opts.inject) assert.equal(events.input({ source: "interactive", text: opts.inject }, ctx).action, "handled");
      if (opts.unrelated) branch.push({type: "message", message: {role: "user"}});
      branch.push({id: "reply", type: "message", message: {
        role: "assistant", stopReason: opts.finish ?? "stop",
        content: [{type: "thinking", thinking: "omit"}, {type: "text", text: opts.reply ?? "Review the export."}],
      }});
      events.turn_end({outcome: "completed", messageEntryId: "reply"});
      events.agent_settled({aborted: opts.aborted ?? false});
    },
    async navigateTree(id: string, options: any) {
      assert.equal(id, "base");
      assert.deepEqual(options, {summarize: false});
      jumps++;
      if (!opts.cancelled) branch.splice(1);
      return {cancelled: !!opts.cancelled};
    },
  } as unknown as ExtensionCommandContext;
  await handler(opts.args ?? "Review the export", ctx);
  assert.equal(events.tool_call({toolName: "read"}), undefined, "guard must be released");
  return {sent, editor, jumps, notices};
}

test("conversation-only mode supplies guidance but hands over just the finished text", async () => {
  const result = await scenario({reply: "Sprawdź eksport zamówień."});
  assert.equal(result.editor, "Sprawdź eksport zamówień.");
  assert.equal(result.jumps, 1);
  assert.equal(result.sent.length, 1);
  assert.match(result.sent[0], /No tools are available/);
  assert.match(result.sent[0], /GDP-wired/);
  assert.match(result.sent[0], /counterexample/);
});

test("an existing draft and attempted follow-up survive the rewrite", async () => {
  assert.equal((await scenario({editor: "  my notes  "})).editor, "  my notes  ");
  const result = await scenario({inject: "Keep my correction"});
  assert.equal(result.editor, "Keep my correction");
  assert.equal(result.jumps, 1);
});

test("cancellation and invalid answers leave the editor empty and restore the branch", async () => {
  for (const opts of [{aborted: true}, {finish: "error"}, {finish: "length"},
    ...["/new", "!echo hello", "   ", "x\u0000y", "a\u202eb", "a\tb"].map(reply => ({reply}))]) {
    const result = await scenario(opts);
    assert.equal(result.editor, "");
    assert.equal(result.jumps, 1);
  }
});

test("another session or user message prevents navigation and copying", async () => {
  for (const opts of [{stale: true}, {unrelated: true}]) {
    const result = await scenario(opts);
    assert.equal(result.jumps, 0);
    assert.equal(result.editor, "");
  }
  assert.equal((await scenario({cancelled: true})).editor, "");
});

test("no task or busy session starts no rewrite", async () => {
  assert.deepEqual((await scenario({args: ""})).sent, []);
  assert.deepEqual((await scenario({busy: true})).sent, []);
});
