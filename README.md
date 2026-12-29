# Fabric Brief

Turn a rough request into a prompt you can edit before sending. `/brief` uses the current Pi model, reads relevant project evidence through Pi Fabric, then returns to your original conversation branch.

```text
/brief Fix the CSV export. Preserve duplicate orders. Row order can change.
```

An example of what might land in your editor

> Trace the export from the source report to the downloaded CSV. Find where repeat orders disappear and fix it without introducing an ordering requirement. Compare the frequency of each order ID with the source. For example, an export of [12, 31, 31] must fail when the source is [12, 12, 31], even though the row count and set of IDs match. A reordered copy must pass. Use local GDP-wired to check the multiplicity law where faithfully modeled and replay both examples against the final CSV.

You can revise the prompt, send it with **Enter**, or discard it. Brief never submits the generated prompt.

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

If you type while Main is drafting, your text takes priority. When the editor is occupied, retrieve the generated prompt from `/tree`. To uninstall, run `pi remove "$PWD"` from the same directory.

## What runs

1. A hidden Pi message asks Main for a rewrite. A simple wording change can use the supplied text alone.
2. For technical requests, Main can use up to six bounded lookups through `fabric_exec`. The extension recognizes full-code and Schema enforce mode and uses the active TypeScript or Python kernel. If the required capability is missing, Brief announces that it will use the conversation alone.
3. The draft names the evidence, behavior to preserve, and a check that distinguishes a correct result from a plausible mistake. Main chooses how to solve the task after you submit it.
4. Pi restores the original branch without summarizing. The extension transfers only a completed plain-text reply from the same run. An intervening user message or a cancelled navigation prevents the transfer.

Main stays busy while drafting. There is no second Pi process, worker pool, background queue or automatic workflow. The package has no runtime npm dependencies. No changes to Pi Fabric are required.

### Verification

The draft asks the future executor to use a trusted local [GDP-wired](https://github.com/monotykamary/gdp-wired) verifier for mandated proofs and material laws that can be modeled faithfully. It asks for a checked proof, a failing alternative, an implementation replay and observed solver counts. Missing required evidence keeps the affected claim on HOLD. Visual and qualitative outcomes need direct observations.

Brief only **writes the instructions**. It never runs a solver, installs one or enforces later execution. You can edit or remove any instruction before sending.

### Read-only scope

During drafting the Pi tool hook accepts only fixed programs for `read`, `grep`, `find` and `ls` with separate data arguments. It checks the resolved project path and blocks direct tools, arbitrary programs, shell commands, workers and background calls. A deny-only Fabric action hook adds a second check on supported hosts with `approvals.policyHooks` enabled. Existing host permissions still apply.

Use trusted Pi extensions and project directories. These checks govern the drafting calls. They do not isolate the operating system, change other extensions, or roll back side effects. Fabric can start speculative reads before Pi's tool hook. Set `speculation.enabled` to `false` in Fabric if all reads must wait for that hook. Relevant project excerpts can reach the current model and remain in session history.

## Development

Tested with Pi 1.12.0 and Pi Fabric 0.154.4. The pinned development packages are only needed for verification.

```sh
npm ci
npm run typecheck
npm test
```

The integration tests use real Pi and Fabric sessions with a scripted model and simulated editor. They check that a value known only to a temporary file reaches the model, a write is blocked, the original conversation returns, and the draft is never sent. Unit tests cover stale replies, cancelled navigation, editor preservation, fallback and lookup limits. These checks do not measure live prompt quality or cost.

## Origins

The editor interaction draws on [pi-better](https://github.com/nicobailon/pi-better) and [Intent's earlier editor command](https://github.com/asx8678/fabric-intent/blob/8d58911b55c77f6e0a340da4be6fee4365fc5385/skills/fabric-intent/pi/improve.ts). The verification guidance draws on [Fabric Intent](https://github.com/asx8678/fabric-intent). [Pi Fabric](https://github.com/fabric-runtime/pi-fabric) owns tool execution. See [third-party notices](THIRD_PARTY_NOTICES.md).
