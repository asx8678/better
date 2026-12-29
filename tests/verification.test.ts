import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bool, count, fun, proveDecision } from "gdp-wired";
import { costs } from "gdp-wired/solver";
import { prepareDraft } from "../handoff.ts";

// Model the policy decision for a valid reply. Applicability is a semantic
// judgment by Main. These laws check the effect of that judgment on the editor.
test("GDP-wired proves the handoff policy and checks a mistaken exemption", t => {
  const start = costs.solves;
  const inputs = { direct: bool, requested: bool, present: bool };
  function model(ignoreRequest: boolean) {
    return fun("handoff").inputs(inputs).returns(({ direct, requested, present }) => {
      const needed = ignoreRequest ? direct.not() : direct.not().or(requested);
      return { copies: count(present).plus(count(needed.and(present.not()))) };
    });
  }
  const policy = model(false);
  const required = (m: typeof policy) => m.law("required",
    x => x.requested.or(x.direct.not()), y => y.copies.eq(1));
  const qualitative = policy.law("qualitative",
    x => x.direct.and(x.requested.not(), x.present.not()), y => y.copies.eq(0));
  for (const law of [required(policy), qualitative]) {
    const result = proveDecision(law);
    assert.ok(result.proven && result.checked);
  }
  const mutant = model(true);
  const bad = proveDecision(required(mutant));
  assert.equal(bad.stuck, "sat");
  assert.deepEqual(bad.witness, { direct: 1, requested: 1, present: 0 });

  const clause = readFileSync(new URL("../verification.md", import.meta.url), "utf8").trim();
  const bits = [false, true];
  for (const direct of bits) for (const requested of bits) for (const present of bits) {
    const input = { direct, requested, present };
    const request = requested ? "Check with GDP-wired." : "Review the summary.";
    const base = "Review the summary for clarity.";
    const draft = (direct ? "[DIRECT]\n" : "") + base + (present ? "\n\n" + clause : "");
    const actual = prepareDraft(draft, request, []);
    const { copies } = policy.run(input);
    assert.equal(actual, copies ? base + "\n\n" + clause : base);
    if (direct && requested && !present) assert.equal(mutant.run(input).copies, 0);
  }
  t.diagnostic(`2 kernel-checked laws, 1 counterexample, 8 replays, ${costs.solves - start} solver calls`);
});
