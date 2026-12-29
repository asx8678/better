import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ExtensionAPI, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import type { FabricActionPolicyRegistrationV1 } from "pi-fabric/protocol";

// Only data varies. Never evaluate, parse or interpolate the model's program.
const programs = {
  typescript: {
    read: "return await pi.read({path:π.path,offset:Number(π.offset),limit:160})",
    grep: "return await pi.grep({path:π.path,pattern:π.pattern,limit:20})",
    find: "return await pi.find({path:π.path,pattern:π.pattern,limit:20})",
    ls: "return await pi.ls({path:π.path,limit:60})",
  },
  python: {
    read: "return await pi.read(path=π.path,offset=int(π.offset),limit=160)",
    grep: "return await pi.grep(path=π.path,pattern=π.pattern,limit=20)",
    find: "return await pi.find(path=π.path,pattern=π.pattern,limit=20)",
    ls: "return await pi.ls(path=π.path,limit=60)",
  },
};
type Kernel = keyof typeof programs;
const maxAttempts = 6;

function detect(pi: ExtensionAPI): Kernel | undefined {
  if (!pi.getActiveTools().includes("fabric_exec")) return;
  let full = false;
  pi.events.emit("pi-fabric:tool-placement:v1", {
    tools: [],
    reply(result: { version: number; mode: string }) {
      full = result?.version === 1 && ["full-code", "enforce"].includes(result.mode);
    },
  });
  if (!full) return;
  const schema = pi.getAllTools().find(t => t.name === "fabric_exec")?.parameters;
  const description = (schema as { properties?: { code?: { description?: unknown } } })?.properties?.code?.description;
  if (typeof description !== "string") return;
  if (description.startsWith("TypeScript function body.")) return "typescript";
  if (description.startsWith("Python async function body")) return "python";
}

function inProject(cwd: string, path: unknown, tool: string): boolean {
  if (typeof path !== "string" || !path.trim() || isAbsolute(path) ||
      /^(~|file:)|[\x00-\x1f]|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(path)) return false;
  try {
    const target = realpathSync(resolve(cwd, path));
    const part = relative(realpathSync(cwd), target);
    if (isAbsolute(part) || part === ".." || part.startsWith(".." + sep)) return false;
    const stat = statSync(target);
    return tool === "read" ? stat.isFile() : stat.isDirectory() || (tool === "grep" && stat.isFile());
  } catch {
    return false;
  }
}

export function draftingGuard(pi: ExtensionAPI, cwd: string) {
  const kernel = detect(pi);
  const templates = kernel ? Object.entries(programs[kernel]) : [];
  const calls = new Map<string, { tool: string; path: string }>();
  let attempts = 0;
  let unregister: (() => void) | undefined;
  const instructions = kernel
    ? `At most ${maxAttempts} fabric_exec calls, including failed attempts. Use exactly one program below per call.
Put path (existing project-relative path, "." for root), offset (1-based for read), or pattern (for grep/find) in payloads as strings. No background calls. No other tools.
${templates.map(([, code]) => code).join("\n")}`
    : "No tools are available for this draft. Use only the conversation and identify unverified assumptions.";

  // Optional extra check at Fabric's approval stage. Never grant an approval.
  if (kernel) pi.events.emit("pi-fabric:action-policy:register:v1", {
    version: 1, name: "fabric-brief",
    hook({ action, context }) {
      const parent = calls.get(context.parentToolCallId ?? "");
      if (parent && action.ref !== "pi." + parent.tool)
        return { decision: "deny", reason: "Unexpected action during /brief." };
    },
    respond(result) { if (result.ok) unregister = result.unregister; },
  } satisfies FabricActionPolicyRegistrationV1);

  function accepts(event: ToolCallEvent): boolean {
    const { toolName, toolCallId, parentToolCallId, input } = event;
    if (parentToolCallId !== undefined) {
      const expected = calls.get(parentToolCallId);
      return "path" in input && !!expected && expected.tool === toolName && expected.path === input.path &&
        inProject(cwd, input.path, toolName);
    }
    if (++attempts > maxAttempts || toolName !== "fabric_exec" || calls.has(toolCallId)) return false;
    const { code, payloads, background } = input;
    if (typeof code !== "string" || background || !payloads || typeof payloads !== "object" ||
        Object.keys(input).some(key => !["code", "payloads", "timeout_ms", "background", "display"].includes(key))) return false;
    const tool = templates.find(([, text]) => text === code.trim().replace(/;$/, ""))?.[0];
    const data = payloads as Record<string, string>;
    if (!tool || !inProject(cwd, data.path, tool)) return false;
    const keys = tool === "read" ? ["path", "offset"] : tool === "ls" ? ["path"] : ["path", "pattern"];
    if (Object.keys(data).length !== keys.length ||
        !keys.every(k => Object.hasOwn(data, k) && typeof data[k] === "string" && data[k].trim())) return false;
    if (tool === "read" && !/^[1-9]\d{0,8}$/.test(data.offset)) return false;
    calls.set(toolCallId, { tool, path: data.path });
    return true;
  }
  return { instructions, kernel, accepts, finish: (id: string) => calls.delete(id), dispose: () => unregister?.() };
}
