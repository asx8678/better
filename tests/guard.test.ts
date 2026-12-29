import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import type { FabricActionPolicyRegistrationV1 } from "pi-fabric/protocol";
import { draftingGuard } from "../guard.ts";

function host(mode = "full-code", description = "TypeScript function body.") {
  let registration: FabricActionPolicyRegistrationV1 | undefined;
  const api = {
    getActiveTools: () => ["fabric_exec"],
    getAllTools: () => [{ name: "fabric_exec", parameters: { properties: { code: { description } } } }],
    events: {
      emit(key: string, value: any) {
        if (key.endsWith("tool-placement:v1")) value.reply({ version: 1, mode });
        else registration = value;
      },
    },
  } as unknown as ExtensionAPI;
  const guard = draftingGuard(api, process.cwd());
  return { guard, registration };
}

const code = "return await pi.read({path:π.path,offset:Number(π.offset),limit:160})";
const payloads = { path: "package.json", offset: "1" };
const call = (arg = {}, id = "a"): ToolCallEvent => ({
  type: "tool_call", toolName: "fabric_exec", toolCallId: id, input: { code, payloads, ...arg },
});

test("no fallback from unknown hosts to arbitrary programs", () => {
  for (const { guard } of [host("orchestration"), host("full-code", "Unknown kernel")]) {
    assert.equal(guard.kernel, undefined);
    assert.equal(guard.accepts(call()), false);
  }
});

test("a read is linked to its own nested call and ends with its parent", () => {
  const { guard } = host("enforce");
  const nested = { ...call(), toolName: "read", parentToolCallId: "a", toolCallId: "a/1",
    input: { path: payloads.path } } as ToolCallEvent;
  assert.equal(guard.accepts(nested), false);
  assert.ok(guard.accepts(call()));
  assert.ok(guard.accepts(nested));
  assert.equal(guard.accepts({ ...nested, toolName: "write" } as ToolCallEvent), false);
  assert.equal(guard.accepts({ ...nested, input: { path: "brief.md" } } as ToolCallEvent), false);
  guard.finish("a");
  assert.equal(guard.accepts(nested), false);
});

test("policy hook can deny but never grants approval", async () => {
  const { guard, registration } = host();
  assert.ok(registration);
  assert.ok(guard.accepts(call()));
  const inspect = (ref: string) => registration.hook({
    context: { parentToolCallId: "a", caller: "program" }, action: { ref },
  } as Parameters<typeof registration.hook>[0]);
  assert.equal(await inspect("pi.read"), undefined);
  assert.equal((await inspect("pi.edit"))?.decision, "deny");
  assert.equal((await inspect("agents.spawn"))?.decision, "deny");
});

test("rejects unlisted tools, arbitrary programs, invalid arguments and background execution", () => {
  for (const event of [
    ...["read", "bash", "edit", "write", "subagent"].map(toolName => ({ ...call(), toolName })),
    call({ code: "return await agents.spawn({})" }), call({ code: code + "; return 1" }),
    call({ background: true }), call({ extra: true }), call({ payloads: null }),
    call({ payloads: { ...payloads, offset: "0" } }), call({ payloads: { ...payloads, extra: true } }),
  ]) assert.equal(host().guard.accepts(event as ToolCallEvent), false);
});

test("read paths must resolve inside the working directory, including through symlinks", t => {
  const dir = mkdtempSync(join(process.cwd(), "draft-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  symlinkSync(tmpdir(), join(dir, "outside"), "junction");
  for (const path of ["../", "file:///etc/hosts", "~", "/etc/hosts", "missing", "."]) {
    assert.equal(host().guard.accepts(call({ payloads: { ...payloads, path } })), false);
  }
  const path = join(dir.slice(process.cwd().length + 1), "outside");
  assert.equal(host().guard.accepts(call({ code: "return await pi.ls({path:π.path,limit:60})", payloads: { path } })), false);
});

test("six attempts include rejected calls", () => {
  const { guard } = host();
  for (let i = 0; i < 5; i++) assert.equal(guard.accepts(call({ code: "" })), false);
  assert.ok(guard.accepts(call()));
  assert.equal(guard.accepts(call({}, "last")), false);
});
