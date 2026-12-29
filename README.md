# Fabric Brief 0.2.0

Turn a rough request into a prompt you can edit before sending. `/brief` uses the current Pi model, reads relevant project evidence through Pi Fabric, then returns to your original conversation branch.

```text
/brief Fix the CSV export. Preserve duplicate orders. Row order can change.
```

For example, the editable request could start like this.

> Trace the export from the report to the downloaded CSV. Preserve the frequency of every order ID. For input [12, 12, 31], reject [12, 31, 31] even though the length and distinct IDs match. Accept [31, 12, 12]. Recheck both examples after the fix.

Brief adds a [verification requirement](verification.md) for this counting rule. You can revise the prompt, send it with **Enter**, or discard it. Brief never submits the generated prompt.

## Try it

Use Node.js 24 or later and an interactive Pi session with Pi Fabric enabled. From a checkout of this project, try the extension for one session.

```sh
pi -e "$PWD/index.ts"
```

For regular use, install the local package and restart Pi. Keep the checkout in place.

```sh
pi install "$PWD"
```

| Command | Result |
| --- | --- |
| `/brief <request>` | Draft a prompt for this request using the current conversation for context. |
| `/brief` | Improve the current task on this branch, including corrections. |
| **Esc** while drafting | Cancel the current Pi run. No partial answer is copied. |
| `/tree` | Revisit the research and draft. |

If you type while Main is drafting, your text takes priority. You can inspect the raw model reply in `/tree`. Only the editable handoff includes Brief's automatic verification text. To uninstall, run `pi remove "$PWD"` from the same directory.

## What runs

1. A hidden Pi message asks Main for a rewrite. A simple wording change can use the supplied text alone.
2. For technical requests, Main can use up to six bounded lookups through `fabric_exec`. The extension recognizes full-code and Schema enforce mode and uses the active TypeScript or Python kernel. If the required capability is missing, Brief announces that it will use the conversation alone.
3. Main is asked to cite the relevant path or symbol, state the rule, and give a concrete failure and a working control. It chooses how to solve the task after you submit it.
4. Pi restores the original branch without summarizing. Brief checks the completed reply from the same run and prepares the editor text. An intervening user message or a cancelled navigation prevents the transfer.

Main stays busy while drafting. There is no second Pi process, worker pool, background queue or automatic workflow. The package has no runtime npm dependencies. No changes to Pi Fabric are required.

Brief leaves the editor alone for incomplete replies, command prefixes, JSON wrappers, fenced code and detected source copies. It checks for adjacent code lines from the explicit request or latest user message, and repeated lines from this run's Fabric reads. This catches common copy errors. A single line or a paraphrase can still get through. Review the result before sending.

### Verification

**Local [GDP-wired](https://github.com/monotykamary/gdp-wired) is mandatory for required proofs and material rules that can be modeled faithfully.** Examples include ordering, retries, conservation and state changes. The executor must check assumptions and reachability, obtain a kernel-checked proof, refute a wrong alternative and replay the behavior on the final implementation. Missing evidence or permissions leave that claim on **HOLD**.

Brief appends a fixed English requirement even if Main forgot it. The request itself stays in the user's language. For purely qualitative work such as polishing tone, Main can mark the reply with `[DIRECT]` on its own first line. Brief removes the marker before checking the text. Naming GDP-wired or explicitly asking for a proof in English overrides this exemption. Unmarked drafts get the conditional requirement by default. Main can misclassify a task, so check the law and examples before sending.

This enforces the requirement at handoff. The draft never installs software, runs a solver or grants new permissions. You retain control of the text and the later execution.

### Read-only scope

During drafting the Pi tool hook accepts only fixed programs for `read`, `grep`, `find` and `ls` with separate data arguments. It checks the resolved project path and blocks direct tools, arbitrary programs, shell commands, workers and background calls. A deny-only Fabric action hook adds a second check on supported hosts with `approvals.policyHooks` enabled. Existing host permissions still apply.

Use trusted Pi extensions and project directories. These checks govern the drafting calls. They do not isolate the operating system, change other extensions, or roll back side effects. Fabric can start speculative reads before Pi's tool hook. Set `speculation.enabled` to `false` in Fabric if all reads must wait for that hook. Relevant project excerpts can reach the current model and remain in session history.

## Development

Tested with Pi 1.12.0 and Pi Fabric 0.154.4. GDP-wired 0.75.1 is a development dependency. Include optional packages for the Fabric Python kernel.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

The integration tests use real Pi and Fabric sessions with a scripted model and simulated editor. They check file reads, blocked writes, branch restoration and editor handoff. The [GDP-wired test](tests/verification.test.ts) proves two policy laws, checks a deliberately broken exemption and compares all eight input combinations with the handoff code. It verifies the policy given Main's classification. Live model quality and task-specific proofs require separate evaluation.

## Origins

The editor interaction draws on [pi-better](https://github.com/nicobailon/pi-better) and [Intent's earlier editor command](https://github.com/asx8678/fabric-intent/blob/8d58911b55c77f6e0a340da4be6fee4365fc5385/skills/fabric-intent/pi/improve.ts). The verification guidance draws on [Fabric Intent](https://github.com/asx8678/fabric-intent). [Pi Fabric](https://github.com/fabric-runtime/pi-fabric) owns tool execution. See [third-party notices](THIRD_PARTY_NOTICES.md).
