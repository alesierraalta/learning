package engine

// Probes for #506: a plan part's id and slug are path segments of the artifact
// names, so an unsafe one is refused, and a remedial part — the only part a plan
// adds after planning — never reaches outside the workspace. They pin
// docs/protocol.md ("Confine artifacts and state to canonical workspace; reject
// traversal and symlink escapes") and the part-id/slug contract of
// docs/engine.md, driving the public surface (Run/Report) only.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// --- probe helpers ---------------------------------------------------------

// tspAccepted reports whether a report claims the command was accepted,
// completed, waiting or skipped (the statuses the adapter may treat as passing
// per docs/protocol.md) with exit 0.
func tspAccepted(rep Report, code int) bool {
	if code != ExitOK {
		return false
	}
	switch rep.Status {
	case "accepted", "completed", "waiting", "skipped":
		return true
	}
	return false
}

// tspCheck returns one check by id.
func tspCheck(rep Report, id string) (Check, bool) {
	for _, c := range rep.Checks {
		if c.ID == id {
			return c, true
		}
	}
	return Check{}, false
}

// tspState returns the decoded engine state.
func tspState(t *testing.T, f *fixture) map[string]any {
	t.Helper()
	raw := f.tryReadState(t)
	if raw == nil {
		t.Fatal("state.json is missing")
	}
	var st map[string]any
	if err := json.Unmarshal(raw, &st); err != nil {
		t.Fatalf("state.json is not valid JSON: %v", err)
	}
	return st
}

// tspPartOrder returns the recorded part order of a run.
func tspPartOrder(t *testing.T, f *fixture) []string {
	t.Helper()
	st := tspState(t, f)
	raw, _ := st["partOrder"].([]any)
	out := make([]string, 0, len(raw))
	for _, v := range raw {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// tspInsideWorkspace reports whether the workspace-relative path stays inside
// the workspace after cleaning. The contract confines every artifact to the
// canonical workspace: "Confine artifacts and state to canonical workspace;
// reject traversal and symlink escapes" (docs/protocol.md).
func tspInsideWorkspace(ws, rel string) bool {
	full := filepath.Clean(filepath.Join(ws, filepath.FromSlash(rel)))
	back, err := filepath.Rel(ws, full)
	if err != nil {
		return false
	}
	return back != ".." && !strings.HasPrefix(back, ".."+string(filepath.Separator)) && !filepath.IsAbs(back)
}

// tspSingleSegment is the shape of a value the contract uses as a path segment
// (plan part id and slug): non-empty, never "." or "..", and no separator.
func tspSingleSegment(s string) bool {
	if s == "" || s == "." || s == ".." {
		return false
	}
	return !strings.ContainsAny(s, "/\\\x00")
}

// tspReceiptPaths lists every workspace-relative artifact a run has recorded
// in its stage receipts.
func tspReceiptPaths(t *testing.T, f *fixture) []string {
	t.Helper()
	st := tspState(t, f)
	var out []string
	visit := func(rec any) {
		m, ok := rec.(map[string]any)
		if !ok {
			return
		}
		receipts, _ := m["receipts"].(map[string]any)
		for rel := range receipts {
			out = append(out, rel)
		}
	}
	if global, ok := st["global"].(map[string]any); ok {
		for _, rec := range global {
			visit(rec)
		}
	}
	if parts, ok := st["parts"].(map[string]any); ok {
		for _, raw := range parts {
			ps, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			stages, _ := ps["stages"].(map[string]any)
			for _, rec := range stages {
				visit(rec)
			}
		}
	}
	return out
}

// tspStrictFailedPart drives the strict flow until part p1 has failed its
// mini-quiz, which leaves the run owing a remedial part (docs/engine.md,
// "strict flow").
func tspStrictFailedPart(t *testing.T) *fixture {
	t.Helper()
	f := strictReady(t)
	f.writeExplanation(t, "p1", true, "v1")
	f.advanceOK(t, "explanation")
	f.writeQuizQuestions(t, "p1")
	f.writeQuizAnswers(t, "p1", 2)
	rep := f.advanceOK(t, "quiz")
	if rep.NextStage != stageRemedial || rep.Part != "p1" {
		t.Fatalf("fixture did not close part p1: next = %s/%s, want remedial/p1", rep.NextStage, rep.Part)
	}
	return f
}

// tspSetPlanField rewrites one field of one plan part, leaving every other
// byte of the plan alone (the tutor declares a remedial part without replanning).
func tspSetPlanField(t *testing.T, f *fixture, id, field, value string) {
	t.Helper()
	var doc map[string]any
	if err := json.Unmarshal(f.read(t, "plan.json"), &doc); err != nil {
		t.Fatal(err)
	}
	parts, _ := doc["parts"].([]any)
	for _, raw := range parts {
		p, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		if p["id"] == id {
			p[field] = value
		}
	}
	f.writeJSON(t, "plan.json", doc)
}

// --- path traversal through plan ids and slugs -----------------------------

// docs/protocol.md: "Confine artifacts and state to canonical workspace; reject
// traversal and symlink escapes." docs/engine.md: a part id and slug are path
// segments of the artifact names. A remedial part joins the plan without
// replanning, so this is where an unvalidated id can enter the state machine.
func TestTSPEngineRemedialPartIDIsASinglePathSegment(t *testing.T) {
	f := tspStrictFailedPart(t)
	const unsafe = "../../../escape"
	f.addRemedial(t, unsafe, "p1", "p1",
		"Falló los dos casos de quórum: no divide la mayoría y confunde réplica con respaldo.", "Refuerzo")

	rep, code := f.run(t, f.opts("status", ""))
	if rep.Part != "" && !tspSingleSegment(rep.Part) {
		t.Fatalf("status admits part %q (status %q, next stage %q, exit %d, checks %+v); a plan part id is a path segment, so %q must be refused, not taught",
			rep.Part, rep.Status, rep.NextStage, code, rep.Checks, unsafe)
	}
	if tspAccepted(rep, code) {
		if c, ok := tspCheck(rep, "plan-structure"); ok && c.Status == "PASS" {
			t.Fatalf("status reports a PASS plan-structure for a plan carrying the unsafe part id %q", unsafe)
		}
	}
}

// Same defect, observed through the artifact the engine would read: the part
// note template resolves the slug, so an unsafe slug names a file outside the
// workspace. The contract confines every artifact to the workspace.
func TestTSPEngineRemedialPartSlugNeverReachesOutsideTheWorkspace(t *testing.T) {
	f := tspStrictFailedPart(t)
	const unsafe = "../../../../escape"
	f.addRemedial(t, unsafe, "p1", "p1",
		"Falló los dos casos de quórum: no divide la mayoría y confunde réplica con respaldo.", "Refuerzo")

	// The canonical explanation name the contract documents for this part:
	// explicaciones/Parte {index} - {slug}.md (docs/engine.md, artifact table).
	rel := "explicaciones/Parte 2 - " + unsafe + ".md"
	escaped := filepath.Join(f.ws, filepath.FromSlash(rel))
	if tspInsideWorkspace(f.ws, rel) {
		t.Fatalf("probe is blind: %s stays inside %s", escaped, f.ws)
	}

	// Attack precondition: a fully valid part note exists only outside the
	// workspace (whoever writes the plan can place it there).
	f.writeExplanation(t, unsafe, true, "v1")
	if _, err := os.Stat(escaped); err != nil {
		t.Fatalf("attack fixture missing at %s: %v", escaped, err)
	}

	rep, code := f.run(t, f.opts("advance", "explanation"))
	if tspAccepted(rep, code) {
		t.Fatalf("advance explanation for part %q was accepted using %s, which is outside the workspace",
			unsafe, escaped)
	}
	// The engine binds recorded reviews to the artifact it read: a pending review
	// naming a path that leaves the workspace proves the read happened there.
	for _, p := range pendingListOf(rep.Evidence) {
		artifact, _ := p["artifact"].(string)
		if artifact != "" && !tspInsideWorkspace(f.ws, artifact) {
			t.Fatalf("the engine bound review %q to artifact %q, which resolves outside the workspace %s",
				p["rule"], artifact, f.ws)
		}
	}
	for _, recorded := range tspReceiptPaths(t, f) {
		if !tspInsideWorkspace(f.ws, recorded) {
			t.Fatalf("recorded receipt %q resolves outside the workspace %s", recorded, f.ws)
		}
	}
}

// Control for the probe above: an unsafe slug on an already-enrolled part is
// refused where plan structure is validated, and nothing is enrolled.
func TestTSPEngineUnsafeSlugInAnEditedPlanIsRefused(t *testing.T) {
	f := strictReady(t)
	tspSetPlanField(t, f, "p1", "slug", "../../../escape")

	rep, code := f.run(t, f.opts("advance", "planning"))
	if tspAccepted(rep, code) {
		t.Fatalf("advance planning accepted a plan whose part slug escapes the workspace: %+v", rep)
	}
	unsafeCheck := false
	for _, c := range rep.Checks {
		if c.Status == "FAIL" && strings.Contains(c.Reason, "unsafe") {
			unsafeCheck = true
		}
	}
	if rep.Status == "blocked" && !unsafeCheck && code != ExitOperational {
		t.Fatalf("blocked plan with an unsafe slug carries no check naming it unsafe: %+v", rep.Checks)
	}
	for _, id := range tspPartOrder(t, f) {
		if !tspSingleSegment(id) {
			t.Fatalf("partOrder recorded the unsafe part %q", id)
		}
	}
}

// docs/protocol.md: ids and slugs are path segments. Non-ASCII, quoting and
// embedded quotes must either be refused fail-closed or accepted and round-trip
// byte for byte; a silently rewritten id would address a different artifact.
func TestTSPEnginePartIDRoundTripsOrIsRefusedFailClosed(t *testing.T) {
	cases := []struct {
		name string
		id   string
	}{
		{"non-ASCII", "réplica-ñ"},
		{"decomposed non-ASCII", "re\u0301plica"},
		{"quoted", `parte "1"`},
		{"embedded newline", "parte\n1"},
		{"empty", ""},
		{"current directory", "."},
		{"parent directory", ".."},
		{"separator", "a/b"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			parts := []partCfg{{id: tc.id, ex: true, vis: true, title: "Parte"}}
			f := newFixture(t)
			f.initOK(t)
			f.writePlan(t, parts...)
			rep, code := f.run(t, f.opts("advance", "preparation"))

			if tc.id == "" || tc.id == "." || tc.id == ".." || strings.ContainsAny(tc.id, "/\\") {
				if tspAccepted(rep, code) {
					t.Fatalf("preparation accepted the unsafe part id %q (%+v)", tc.id, rep.Checks)
				}
				if code == ExitOK {
					t.Fatalf("refusing the unsafe part id %q exited 0", tc.id)
				}
				if ids := tspPartOrder(t, f); len(ids) != 0 {
					t.Fatalf("unsafe part id %q reached partOrder: %v", tc.id, ids)
				}
				return
			}

			if !tspAccepted(rep, code) {
				// A refusal for a value the contract never forbids is a finding of
				// its own; report what was refused instead of guessing.
				t.Fatalf("preparation refused the part id %q although the contract does not exclude it: status %q exit %d (%+v)",
					tc.id, rep.Status, code, rep.Checks)
			}
			ids := tspPartOrder(t, f)
			if len(ids) == 0 {
				// partOrder is enrolled at planning; drive the remaining prefix.
				f.writeDiagQuestions(t, buildDiagQuestions(6, 6, parts...))
				f.writeDiagAnswersFor(t, parts, 2)
				f.advanceOK(t, "diagnosis")
				f.methodIfAsked(t)
				f.writePlanWith(t, "Dificultades detectadas.", []string{"d3"}, parts...)
				f.advanceOK(t, "planning")
				ids = tspPartOrder(t, f)
			}
			if len(ids) != 1 || ids[0] != tc.id {
				t.Fatalf("partOrder = %q, want the id %q byte for byte", ids, tc.id)
			}
		})
	}
}

// A slug is a path segment of the artifact name too. Accepting one must keep
// every resolved part note inside the workspace; refusing one must fail closed.
func TestTSPEnginePartSlugIsContainedOrRefused(t *testing.T) {
	cases := []struct {
		name   string
		slug   string
		unsafe bool
	}{
		{"quoted", `parte-"1"`, false},
		{"embedded newline", "parte\n1", false},
		{"non-ASCII", "réplica-ñ", false},
		{"space", "parte 1", false},
		{"parent directory", "..", true},
		{"separator", "a/b", true},
		{"escape", "../../../escape", true},
		{"empty", "", true},
	}
	accepted := 0
	refused := 0
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			f.initOK(t)
			f.writePlan(t, partCfg{id: "p1", ex: true, vis: true, title: "Parte"})
			tspSetPlanField(t, f, "p1", "slug", tc.slug)

			rep, code := f.run(t, f.opts("advance", "preparation"))
			rel := "explicaciones/Parte 1 - " + tc.slug + ".md"
			if tspAccepted(rep, code) {
				accepted++
				if tc.unsafe {
					t.Fatalf("preparation accepted the unsafe slug %q (%+v)", tc.slug, rep.Checks)
				}
				if !tspInsideWorkspace(f.ws, rel) {
					t.Fatalf("preparation accepted the slug %q, whose part note %q resolves outside the workspace %s",
						tc.slug, rel, f.ws)
				}
				return
			}
			refused++
			if code == ExitOK {
				t.Fatalf("refusing the slug %q exited 0", tc.slug)
			}
		})
	}
	// Both branches must be exercised, or the containment relation is untested.
	if accepted == 0 || refused == 0 {
		t.Fatalf("probe went blind: %d slug(s) accepted, %d refused (want both branches exercised)", accepted, refused)
	}
}

// The verifier's shape (#506): a part whose plan entry carries the "remedia"
// key with an empty value is still an ordinary plan part — it names artifacts
// like any other. If the planning receipt leaves it out, a later slug edit is
// never noticed and the engine reads and binds a note outside the workspace.
func TestTSPEngineEmptyRemediaPartNeverReachesOutsideTheWorkspace(t *testing.T) {
	parts := []partCfg{{id: "p1", ex: true, vis: true, title: "Parte"}}
	f := newFixture(t)
	f.rules = strictRulesFile(t)
	f.initOK(t)
	f.writePlan(t, parts...)
	f.advanceOK(t, "preparation")
	f.writeDiagQuestions(t, buildDiagQuestions(6, 6, parts...))
	f.writeDiagAnswersFor(t, parts, 2)
	f.advanceOK(t, "diagnosis")
	f.methodIfAsked(t)
	f.writePlanWith(t, "Dificultades detectadas.", []string{"d3"}, parts...)

	// The declared part carries the key with no part named: not a remedial
	// declaration, so it stays part of the plan the planning receipt covers.
	tspSetPlanField(t, f, "p1", "remedia", "")
	f.advanceOK(t, "planning")

	// Post-planning edit: the same escape as the remedial probes, on a part the
	// engine has already enrolled.
	const unsafe = "../../../../escape"
	rel := "explicaciones/Parte 1 - " + unsafe + ".md"
	escaped := filepath.Join(f.ws, filepath.FromSlash(rel))
	if tspInsideWorkspace(f.ws, rel) {
		t.Fatalf("probe is blind: %s stays inside %s", escaped, f.ws)
	}
	tspSetPlanField(t, f, "p1", "slug", unsafe)

	// Attack precondition: the only part note worth reading is the fully valid one
	// outside the workspace. An engine that reads it can advance; one that does
	// not cannot tell it apart from a missing note.
	f.writeExplanation(t, "p1", true, "v1")
	if _, err := os.Stat(escaped); err != nil {
		t.Fatalf("attack fixture missing at %s: %v", escaped, err)
	}

	rep, code := f.run(t, f.opts("advance", "explanation"))
	if tspAccepted(rep, code) {
		t.Fatalf("advance explanation was accepted after a post-planning slug edit to %q, reading %s outside the workspace",
			unsafe, escaped)
	}
	for _, p := range pendingListOf(rep.Evidence) {
		artifact, _ := p["artifact"].(string)
		if artifact != "" && !tspInsideWorkspace(f.ws, artifact) {
			t.Fatalf("the engine bound review %q to artifact %q, which resolves outside the workspace %s",
				p["rule"], artifact, f.ws)
		}
	}
	for _, recorded := range tspReceiptPaths(t, f) {
		if !tspInsideWorkspace(f.ws, recorded) {
			t.Fatalf("recorded receipt %q resolves outside the workspace %s", recorded, f.ws)
		}
	}
}

// --- canonical plan: one entry per part, a named refusal ---------------------

// tspCanonicalCheck returns the plan-canonical failure: the check a run carries
// when the strict sequence refuses a plan part.
func tspCanonicalCheck(rep Report) (Check, bool) {
	c, ok := tspCheck(rep, "plan-canonical")
	return c, ok && c.Status == "FAIL"
}

// tspDropPlanField removes one field from one plan part, as a plan edited after
// planning can arrive incomplete (the remedial part a tutor declares by hand).
func tspDropPlanField(t *testing.T, f *fixture, id, field string) {
	t.Helper()
	var doc map[string]any
	if err := json.Unmarshal(f.read(t, "plan.json"), &doc); err != nil {
		t.Fatal(err)
	}
	for _, raw := range doc["parts"].([]any) {
		if p, ok := raw.(map[string]any); ok && p["id"] == id {
			delete(p, field)
		}
	}
	f.writeJSON(t, "plan.json", doc)
}

// tspOutsideBindings fails the probe when a run bound a review to, or recorded a
// receipt of, an artifact outside the workspace.
func tspOutsideBindings(t *testing.T, f *fixture, rep Report) {
	t.Helper()
	for _, p := range pendingListOf(rep.Evidence) {
		artifact, _ := p["artifact"].(string)
		if artifact != "" && !tspInsideWorkspace(f.ws, artifact) {
			t.Fatalf("the engine bound review %q to artifact %q, which resolves outside the workspace %s",
				p["rule"], artifact, f.ws)
		}
	}
	for _, recorded := range tspReceiptPaths(t, f) {
		if !tspInsideWorkspace(f.ws, recorded) {
			t.Fatalf("recorded receipt %q resolves outside the workspace %s", recorded, f.ws)
		}
	}
}

// A1 (#506): the plan is not canonical while one part id is declared twice.
// partRel resolves the FIRST textual match of an id, so an unsafe first entry
// can be read while a safe twin vouches for the part's admission, and the plan
// receipt never notices because the unsafe entry carries the remedial exemption.
// The loaded plan must refuse every entry carrying a repeated id, before any
// stage resolves a part path.
func TestTSPEngineDuplicatePlanPartIsRefusedBeforeAnyRead(t *testing.T) {
	f := strictReady(t)
	const unsafe = "../../../../escape"

	// Replace the single p1 entry with two entries sharing the id: the first
	// carries the unsafe slug and a blank remedial exemption, the second is the
	// original safe entry unchanged.
	var doc map[string]any
	if err := json.Unmarshal(f.read(t, "plan.json"), &doc); err != nil {
		t.Fatal(err)
	}
	var parts []any
	for _, raw := range doc["parts"].([]any) {
		p, ok := raw.(map[string]any)
		if !ok || p["id"] != "p1" {
			parts = append(parts, raw)
			continue
		}
		unsafeEntry := map[string]any{}
		for k, v := range p {
			unsafeEntry[k] = v
		}
		unsafeEntry["slug"] = unsafe
		unsafeEntry["remedia"] = " "
		parts = append(parts, unsafeEntry, p)
	}
	doc["parts"] = parts
	f.writeJSON(t, "plan.json", doc)

	// The canonical explanation name partRel resolves for the first match.
	rel := "explicaciones/Parte 1 - " + unsafe + ".md"
	escaped := filepath.Join(f.ws, filepath.FromSlash(rel))
	if tspInsideWorkspace(f.ws, rel) {
		t.Fatalf("probe is blind: %s stays inside %s", escaped, f.ws)
	}
	// Attack precondition: a fully valid part note exists only outside the
	// workspace, so a run that reads the first match reads it there.
	f.writeExplanation(t, "p1", true, "v1")
	if _, err := os.Stat(escaped); err != nil {
		t.Fatalf("attack fixture missing at %s: %v", escaped, err)
	}

	rep, code := f.run(t, f.opts("status", ""))
	if tspAccepted(rep, code) {
		t.Fatalf("status accepted a plan declaring part p1 twice, reading %s outside the workspace", escaped)
	}
	c, ok := tspCanonicalCheck(rep)
	if !ok || !strings.Contains(c.Reason, `"p1"`) || !strings.Contains(c.Reason, "declared 2 times") {
		t.Fatalf("refusing the duplicate id carries no check that names it: %+v", rep.Checks)
	}

	rep, code = f.run(t, f.opts("advance", "explanation"))
	if tspAccepted(rep, code) {
		t.Fatalf("advance explanation accepted a plan declaring part p1 twice, reading %s outside the workspace", escaped)
	}
	if c, ok := tspCanonicalCheck(rep); !ok || !strings.Contains(c.Reason, `"p1"`) {
		t.Fatalf("advance did not refuse the duplicate id p1: %+v", rep.Checks)
	}
	tspOutsideBindings(t, f, rep)
}

// A2 (#506): a "remedia" value grants the planning-receipt exemption only when,
// trimmed, it names a part. The receipt is the observable: an exempt part is
// left out of the planning hash, so the hash of a plan whose part carries a
// granting "remedia" equals the hash of the same plan without that part. A blank
// value must never buy that exemption, or editing the part stales nothing.
func TestTSPEngineBlankRemediaGrantsNoPlanningExemption(t *testing.T) {
	cases := []struct {
		name   string
		value  any
		grants bool
	}{
		{"empty string", "", false},
		{"single space", " ", false},
		{"tabs and newlines", " \t\n", false},
		{"null", nil, false},
		{"zero", 0, false},
		{"true", true, false},
		{"naming a part", "p1", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			kept := map[string]any{"id": "p1", "slug": "p1"}
			remedial := map[string]any{"id": "p2", "slug": "p2", "remedia": tc.value}

			f.writeJSON(t, "plan.json", map[string]any{"topic": "t", "parts": []any{kept, remedial}})
			withPart, err := planReceipt(f.ws, "plan.json")
			if err != nil {
				t.Fatal(err)
			}
			f.writeJSON(t, "plan.json", map[string]any{"topic": "t", "parts": []any{kept}})
			withoutPart, err := planReceipt(f.ws, "plan.json")
			if err != nil {
				t.Fatal(err)
			}
			granted := withPart == withoutPart
			if granted != tc.grants {
				if tc.grants {
					t.Fatalf("remedia %#v does not grant the exemption it should: the planning hash covers the part", tc.value)
				}
				t.Fatalf("remedia %#v grants the remedial exemption: the planning hash ignores the part, so editing it stales nothing", tc.value)
			}
		})
	}
}

// A3 (#506): an enrolled part that declares a remedial "remedia" is exempt from
// the planning receipt, so editing its slug after planning stales nothing. If
// the edited slug escapes the workspace the part used to leave the sequence
// silently and status still reported "accepted" with zero failing checks. The
// refusal must be loud and name the part.
func TestTSPEngineRefusedEnrolledPartBlocksInsteadOfVanishing(t *testing.T) {
	f := strictReady(t)
	// The part declares its remedial "remedia" in the plan planning records, so
	// it is exempt from the planning receipt from the start. Planning is then
	// re-recorded over that plan.
	tspSetPlanField(t, f, "p1", "remedia", "p1")
	f.advanceOK(t, "planning")

	// Post-planning edit: only the exempt entry changes, so no recorded receipt
	// moves, and the part is enrolled in state.partOrder. Loading the plan is the
	// only place that can notice the slug now names a file outside the workspace.
	tspSetPlanField(t, f, "p1", "slug", "../../../../escape")

	rep, code := f.run(t, f.opts("status", ""))
	if tspAccepted(rep, code) {
		t.Fatalf("status accepted a run from which part p1 left the sequence to an unsafe slug: %+v", rep.Checks)
	}
	c, ok := tspCanonicalCheck(rep)
	if !ok || !strings.Contains(c.Reason, `"p1"`) || !strings.Contains(c.Reason, "unsafe slug") {
		t.Fatalf("the refused part p1 carries no check that names it and why: %+v", rep.Checks)
	}

	rep, code = f.run(t, f.opts("advance", "explanation"))
	if tspAccepted(rep, code) {
		t.Fatalf("advance explanation accepted a run from which part p1 vanished: %+v", rep.Checks)
	}
	if c, ok := tspCanonicalCheck(rep); !ok || !strings.Contains(c.Reason, `"p1"`) {
		t.Fatalf("advance did not refuse the vanished part p1: %+v", rep.Checks)
	}
	tspOutsideBindings(t, f, rep)

	// The refusal blocks; it does not rewrite the recorded sequence behind the
	// tutor's back, so the part is still there to be repaired.
	if order := tspPartOrder(t, f); !slices.Contains(order, "p1") {
		t.Fatalf("state.partOrder lost the refused part p1: %v", order)
	}
}

// A4 (#506): a remedial part declared after planning without a slug names no
// note path at all. It must not disappear from the sequence in silence: the run
// blocks with a check that names the part and says the slug is missing.
func TestTSPEngineRemedialPartWithoutSlugIsRefusedLoudly(t *testing.T) {
	f := tspStrictFailedPart(t)
	f.addRemedial(t, "p1r1", "p1", "p1",
		"Falló los dos casos de quórum: no divide la mayoría y confunde réplica con respaldo.", "Refuerzo")
	tspDropPlanField(t, f, "p1r1", "slug")

	rep, code := f.run(t, f.opts("status", ""))
	if tspAccepted(rep, code) {
		t.Fatalf("status accepted a run whose remedial part p1r1 declares no slug: %+v", rep.Checks)
	}
	c, ok := tspCanonicalCheck(rep)
	if !ok || !strings.Contains(c.Reason, `"p1r1"`) || !strings.Contains(c.Reason, "slug") {
		t.Fatalf("the remedial part without a slug carries no check that names it and what is missing: %+v", rep.Checks)
	}

	rep, code = f.run(t, f.opts("advance", "explanation"))
	if tspAccepted(rep, code) {
		t.Fatalf("advance explanation accepted a remedial part that declares no slug: %+v", rep.Checks)
	}
	if c, ok := tspCanonicalCheck(rep); !ok || !strings.Contains(c.Reason, `"p1r1"`) || !strings.Contains(c.Reason, "slug") {
		t.Fatalf("advance did not say the remedial part p1r1 misses its slug: %+v", rep.Checks)
	}
}

// R1-001 (#506 review): the refusal gate must not depend on the stage the caller
// asked for. While the gate looked at opts.Stage and stood down for a stage whose
// own checks validate plan.json, a caller driving that stage skipped it entirely,
// so frontier() ran over a non-canonical plan and could resolve a part path from
// it. The stage asked for and the stage that is next are different questions: the
// gate has to answer the second one, always.
func TestTSPEngineRefusalGateIgnoresTheRequestedStage(t *testing.T) {
	f := strictReady(t)
	// Precondition: the next stage is part-based, so the frontier would resolve a
	// part path if the gate stood down.
	if stage, part := nextOf(t, f); stage != "explanation" || part != "p1" {
		t.Fatalf("fixture frontier = %s/%s, want the part-based explanation/p1", stage, part)
	}
	const unsafe = "../../../../escape"

	// Two entries share the id p1: the first carries the unsafe slug, the second
	// is the original safe entry. partRel resolves the first textual match.
	var doc map[string]any
	if err := json.Unmarshal(f.read(t, "plan.json"), &doc); err != nil {
		t.Fatal(err)
	}
	var parts []any
	for _, raw := range doc["parts"].([]any) {
		p, ok := raw.(map[string]any)
		if !ok || p["id"] != "p1" {
			parts = append(parts, raw)
			continue
		}
		unsafeEntry := map[string]any{}
		for k, v := range p {
			unsafeEntry[k] = v
		}
		unsafeEntry["slug"] = unsafe
		unsafeEntry["remedia"] = " "
		parts = append(parts, unsafeEntry, p)
	}
	doc["parts"] = parts
	f.writeJSON(t, "plan.json", doc)

	// The canonical note name the first match resolves, and the attack
	// precondition: a fully valid note exists only outside the workspace.
	rel := "explicaciones/Parte 1 - " + unsafe + ".md"
	escaped := filepath.Join(f.ws, filepath.FromSlash(rel))
	if tspInsideWorkspace(f.ws, rel) {
		t.Fatalf("probe is blind: %s stays inside %s", escaped, f.ws)
	}
	f.writeExplanation(t, "p1", true, "v1")
	if _, err := os.Stat(escaped); err != nil {
		t.Fatalf("attack fixture missing at %s: %v", escaped, err)
	}

	// "planning" is a stage that validates the plan itself; asking for it used to
	// exempt the run from the gate while the part-based explanation stayed next.
	for _, cmd := range []string{"advance", "validate"} {
		rep, code := f.run(t, f.opts(cmd, "planning"))
		if rep.Status != "blocked" || code != ExitFailedCheck {
			t.Fatalf("%s --stage planning on a plan declaring part p1 twice = status %q exit %d, want blocked with exit %d (checks %+v)",
				cmd, rep.Status, code, ExitFailedCheck, rep.Checks)
		}
		c, ok := tspCanonicalCheck(rep)
		if !ok || !strings.Contains(c.Reason, `"p1"`) || !strings.Contains(c.Reason, "declared 2 times") {
			t.Fatalf("%s --stage planning skipped the refusal gate: no plan-canonical check names the duplicated part p1 (checks %+v)",
				cmd, rep.Checks)
		}
		tspOutsideBindings(t, f, rep)
	}
}

// R1-002 (#506 review): "remedia" names the part a remedial part remedies, so it
// must be that id exactly. Trimming it rewired " p1 " onto p1 silently, and a
// value naming no declared part left the chain dangling without saying so. Both
// are refused with a check that names the part and the problem, instead of being
// repaired behind the tutor's back.
func TestTSPEngineRemediaMustNameItsPartExactly(t *testing.T) {
	cases := []struct {
		name    string
		remedia string
		want    []string
		refused bool
	}{
		{
			name: "surrounding whitespace", remedia: " p1 ", refused: true,
			want: []string{`"p1r1"`, "whitespace"},
		},
		{
			name: "names no declared part", remedia: "nope", refused: true,
			want: []string{`"p1r1"`, `"nope"`, "no part in plan.json declares"},
		},
		{
			// Control: the exact id of a declared part is what the contract asks
			// for, so it is never refused by this rule.
			name: "names its part exactly", remedia: "p1", refused: false,
			want: []string{`"p1r1"`},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := tspStrictFailedPart(t)
			f.addRemedial(t, "p1r1", "p1", tc.remedia,
				"Falló los dos casos de quórum: no divide la mayoría y confunde réplica con respaldo.", "Refuerzo")

			// status rejects --stage, so the two commands are driven as the
			// adapter drives them: the settle gate asks bare status, the advance
			// names the stage it wants.
			for _, drive := range []struct{ cmd, stage string }{
				{"status", ""},
				{"advance", "explanation"},
			} {
				cmd := drive.cmd
				rep, code := f.run(t, f.opts(drive.cmd, drive.stage))
				c, refused := tspCanonicalCheck(rep)
				if !tc.refused {
					if refused && strings.Contains(c.Reason, `"p1r1"`) {
						t.Fatalf("%s refused the remedial part p1r1 although its remedia %q names the declared part p1 exactly: %+v",
							cmd, tc.remedia, rep.Checks)
					}
					continue
				}
				if rep.Status != "blocked" || code == ExitOK {
					t.Fatalf("%s with remedia %q = status %q exit %d (detail %q), want blocked (a value that does not name its part exactly is refused)",
						cmd, tc.remedia, rep.Status, code, rep.Detail)
				}
				if !refused {
					t.Fatalf("%s with remedia %q was not refused by the plan gate: checks %+v", cmd, tc.remedia, rep.Checks)
				}
				for _, want := range tc.want {
					if !strings.Contains(c.Reason, want) {
						t.Fatalf("%s with remedia %q carries no check that says so: the reason must contain %q, got %q",
							cmd, tc.remedia, want, c.Reason)
					}
				}
			}
		})
	}
}
