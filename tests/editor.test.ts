import test from "node:test";
import assert from "node:assert/strict";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import fabricBrief from "../index.ts";

// Exercise the command boundary independently of provider timing.
async function scenario(opts: {
  reply?: string; editor?: string; inject?: string; aborted?: boolean; cancelled?: boolean;
  stale?: boolean; busy?: boolean; args?: string; unrelated?: boolean; finish?: string;
  previous?: string; read?: string;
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
      buildSessionProjection: () => ({messages: opts.previous
        ? [{role: "user", content: [{type: "text", text: opts.previous}]}] : []}),
    },
    async waitForIdle() {
      assert.ok(events.tool_call({toolName: "bash", input: {command: "never"}}).block);
      if (opts.stale) events.session_shutdown({});
      if (opts.inject) assert.equal(events.input({ source: "interactive", text: opts.inject }, ctx).action, "handled");
      if (opts.unrelated) branch.push({type: "message", message: {role: "user"}});
      if (opts.read) branch.push({type: "message", message: {
        role: "toolResult", content: [{type: "text", text: opts.read}],
      }});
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

test("a qualitative rewrite keeps the user's language and needs no verifier", async () => {
  const result = await scenario({args: "Popraw styl.", reply: "[DIRECT]\nNadaj wstępowi przyjazny ton."});
  assert.equal(result.editor, "Nadaj wstępowi przyjazny ton.");
  assert.equal(result.jumps, 1);
  assert.equal(result.sent.length, 1);
  assert.match(result.sent[0], /No tools are available/);
  assert.match(result.sent[0], /GDP-wired/);
  assert.match(result.sent[0], /counterexample/);
  assert.doesNotMatch(result.sent[0], /JSON string/);
});

test("a technical draft gets the verification requirement even if the model forgot it", async () => {
  const args = "Fix reservation failures. No additional tool calls.";
  const reply = "Preserve the balance on refusal. With 5 left, reject 6 and accept 5. No additional tool calls.";
  const r = await scenario({args, reply});
  assert.equal(r.sent.length, 1);
  assert.ok(r.sent[0].endsWith(args));
  assert.ok(r.editor.startsWith(reply));
  assert.match(r.editor, /GDP-wired is mandatory/);
  assert.match(r.editor, /kernel-checked proof/);
  assert.match(r.editor, /wrong alternative.*replay/);
  assert.match(r.editor, /HOLD/);
  assert.match(r.editor, /CPU\/GPU\/unknown/);
  assert.equal((await scenario({args, reply: r.editor})).editor, r.editor);
  const amended = r.editor + "\nKeep this review read-only.";
  assert.equal((await scenario({args, reply: amended})).editor, amended);
  assert.equal(r.jumps, 1);
});

test("a direct marker cannot waive explicit GDP-wired requests, including implicit /brief", async () => {
  const proof = "Check the transition with GDP-wired.";
  for (const opts of [{args: proof}, {args: "", previous: proof},
    {args: "Prove no overdrafts."}, {args: "", previous: "Require a formal proof."}]) {
    const result = await scenario({...opts, reply: "[DIRECT]\nCheck the transition."});
    assert.match(result.editor, /GDP-wired is mandatory.*HOLD/);
  }
});

test("source echoes from the request or a Fabric lookup stay off the editor", async () => {
  const source = "def read_ids(stream):\n    ids = {row['id'] for row in stream}\n    return sorted(ids)";
  const reply = "Keep repeated IDs in order.\n" + source;
  for (const opts of [{args: reply}, {args: "", previous: reply}, {read: source}]) {
    const r = await scenario({...opts, reply});
    assert.equal(r.editor, "");
    assert.equal(r.jumps, 1);
    assert.match(r.notices.at(-1)!, /\/tree/);
  }
  const concise = "Check read_ids with ['02', '01', '02']. Preserve all three strings in order.";
  assert.ok((await scenario({args: reply, reply: concise})).editor.startsWith(concise));
  const copy = await scenario({args: "Proofread this button.", read: "Sign\nin", reply: "[DIRECT]\nUse Sign in."});
  assert.equal(copy.editor, "Use Sign in.");
});

test("an existing draft and attempted follow-up survive the rewrite", async () => {
  assert.equal((await scenario({editor: "  my notes  "})).editor, "  my notes  ");
  const result = await scenario({inject: "Keep my correction"});
  assert.equal(result.editor, "Keep my correction");
  assert.equal(result.jumps, 1);
});

test("cancellation and invalid answers leave the editor empty and restore the branch", async () => {
  for (const opts of [{aborted: true}, {finish: "error"}, {finish: "length"},
    ...["/new", "!echo hello", "   ", "x\u0000y", "a\u202eb", "a\tb",
      "[DIRECT]\n /new", "[DIRECT]\n!echo", "[DIRECT]", "[NO_CURRENT_REQUEST]",
      '{"draft":"Fix the CSV import."}', '{"task", "def read_ids()"}',
      "Fix it.\n```python\nreturn False\n```", "the rewritten prompt",
    ].map(reply => ({reply}))]) {
    const result = await scenario(opts);
    assert.equal(result.editor, "");
    assert.equal(result.jumps, 1);
  }
});

test("the missing-request sentinel restores an implicit branch without a policy-only draft", async () => {
  const r = await scenario({args: "", previous: "Thanks.", reply: "[NO_CURRENT_REQUEST]"});
  assert.equal(r.jumps, 1);
  assert.equal(r.editor, "");
  assert.match(r.notices.at(-1)!, /No current request/);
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
