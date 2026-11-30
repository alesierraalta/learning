package engine

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"learning/internal/rules"
)

// The strict university flow closes a part only when the learner passed its
// mini-quiz AND the tutor judged their own words as understood. A failed part
// stays closed as failed and owes a remedial part: declared right after it in
// plan.json with "remedia" (the part it remedies) and "analisis" (why the
// learner failed and what they did understand), taught with a mini-quiz whose
// questions differ from every earlier attempt. There is no retry cap.
const (
	stageRemedial       = "remedial"
	minRemedialAnalysis = 40
)

// strictPlan is the plan's view of the part sequence: the parts in plan order
// and, for remedial parts, the part they remedy. refused carries every plan part
// the sequence could not admit, with the reason, so a refusal is never a silent
// drop (#506).
type strictPlan struct {
	order   []string
	remedia map[string]string
	parts   map[string]planPartDoc
	refused []refusedPart
}

// refusedPart is one plan part the strict sequence refuses and why it does.
type refusedPart struct {
	id     string
	reason string
}

func loadStrictPlan(r *rules.Rules, st *State, ws string) strictPlan {
	sp := strictPlan{order: st.PartOrder, remedia: map[string]string{}, parts: map[string]planPartDoc{}}
	if !r.Thresholds.StrictFlow {
		return sp
	}
	plan, err := loadPlan(ws, declPathByKind(r, "preparation", "file_exists"))
	if err != nil {
		return sp
	}
	// The plan must be canonical before any part enters the sequence. partRel
	// resolves a part by the FIRST textual match of its id, so two entries
	// sharing an id let one entry vouch for the admission of another and the
	// first match decide which note the engine reads: a repeated id refuses every
	// entry carrying it instead of letting the first one win (#506).
	declared := map[string]int{}
	for _, p := range plan.Parts {
		declared[p.ID]++
	}
	enrolled := map[string]bool{}
	for _, id := range st.PartOrder {
		enrolled[id] = true
	}
	seen := map[string]bool{}
	refused := map[string]bool{}
	var order []string
	refuse := func(id, reason string) {
		if refused[id] {
			return
		}
		refused[id] = true
		sp.refused = append(sp.refused, refusedPart{id: id, reason: reason})
	}
	for _, p := range plan.Parts {
		if n := declared[p.ID]; n > 1 {
			refuse(p.ID, fmt.Sprintf("is declared %d times in plan.json: a part id names exactly one entry, so the engine refuses every entry that carries it", n))
			continue
		}
		// Every part in the sequence names artifacts (partRel builds
		// explicaciones/Parte {index} - {slug}.md with its index and slug), so an
		// unsafe id or slug is refused here, where the plan is loaded, and never
		// taught: the parts a plan adds after planning reach this loop without
		// validatePlanStructure (#506).
		if reason := inadmissiblePart(p); reason != "" {
			refuse(p.ID, reason)
			continue
		}
		// remedia names the part it remedies, so it must be that id exactly.
		// Trimming it here would silently rewire " p1 " onto a different part
		// (#506 review R1-002), and a value naming no declared part would leave
		// the chain dangling without saying so.
		if remedialDeclared(p.Remedia) {
			if p.Remedia != strings.TrimSpace(p.Remedia) {
				refuse(p.ID, "has a remedia value with surrounding whitespace: name the part it remedies exactly, without spaces")
				continue
			}
			if declared[p.Remedia] == 0 {
				refuse(p.ID, fmt.Sprintf("remedies %q, which no part in plan.json declares", p.Remedia))
				continue
			}
		}
		sp.parts[p.ID] = p
		if remedialDeclared(p.Remedia) {
			sp.remedia[p.ID] = p.Remedia
		}
		if enrolled[p.ID] || remedialDeclared(p.Remedia) {
			order = append(order, p.ID)
			seen[p.ID] = true
		}
	}
	for _, id := range st.PartOrder {
		// state.partOrder outlives a plan edit, so the id it carries is validated
		// again here: a part the plan refused must not slip back into the sequence
		// through the recorded order (#506).
		if seen[id] || refused[id] {
			continue
		}
		if !safeID(id) {
			refuse(id, "has an unsafe id in state.partOrder: a part id is a single path segment")
			continue
		}
		order = append(order, id)
	}
	sp.order = order
	return sp
}

// inadmissiblePart names why a plan part may not join the strict sequence, or ""
// when it may. Its id and slug become workspace path segments (partRel builds
// explicaciones/Parte {index} - {slug}.md with them), so they are validated where
// the plan is loaded and not only where each artifact path is built: a part that
// escapes the workspace is refused, never taught (#506). A part that misses its
// slug names no path at all, so it is refused with the reason that states what is
// missing instead of vanishing from the sequence.
func inadmissiblePart(p planPartDoc) string {
	if !safeID(p.ID) {
		return "has an unsafe id: a part id is a single path segment, never empty, \".\" or \"..\", and carries no separator"
	}
	if strings.TrimSpace(p.Slug) == "" {
		return "misses its slug: every part names its note as explicaciones/Parte {index} - {slug}.md"
	}
	if !safeID(p.Slug) {
		return fmt.Sprintf("has an unsafe slug %q: a slug is a single path segment and cannot leave the workspace", p.Slug)
	}
	return ""
}

// remedialDeclared reports whether a "remedia" value declares a remedial part: it
// names the part the learner failed, never blank. This one criterion decides both
// what loadStrictPlan admits as remedial and what planReceipt may leave out of the
// planning hash (#506): a part whose "remedia" is empty or blank names nothing, so
// it is an ordinary plan part — editing it stales planning like any other edit,
// and it is validated as one instead of being granted the remedial exemption.
func remedialDeclared(remedia string) bool { return strings.TrimSpace(remedia) != "" }

// strictPlanRefusals reports every plan part the strict sequence refuses as one
// FAIL check that names the part and the reason. A refusal is never silent: a
// part that leaves the sequence without a check would let a run report
// "accepted" while a planned part vanished from it (#506). The stages whose own
// checks validate plan.json (plan_valid and planning_link) report the same defect
// under their own id as well; a duplicated report is harmless, a skipped gate is
// not. The gate never looks at the stage a caller asked for: the stage that
// matters is the one the frontier would resolve, and reading it before the
// frontier is the whole point (#506 review R1-001).
func strictPlanRefusals(r *rules.Rules, st *State, ws string) []Check {
	if !r.Thresholds.StrictFlow {
		return nil
	}
	sp := loadStrictPlan(r, st, ws)
	if len(sp.refused) == 0 {
		return nil
	}
	reasons := make([]string, 0, len(sp.refused))
	for _, ref := range sp.refused {
		reasons = append(reasons, fmt.Sprintf("part %q %s", ref.id, ref.reason))
	}
	return []Check{failCheck("plan-canonical", strings.Join(reasons, "; ")+
		"; plan.json must declare every part exactly once, with a safe id and slug, before this run can go on")}
}

// root is the planned part a remedial chain belongs to.
func (sp strictPlan) root(id string) string {
	if r, ok := sp.remedia[id]; ok {
		return r
	}
	return id
}

// remedialOwed reports whether a failed part still lacks the remedial part that
// must follow it in the order.
func (sp strictPlan) remedialOwed(at int) bool {
	if at+1 >= len(sp.order) {
		return true
	}
	next := sp.order[at+1]
	r, ok := sp.remedia[next]
	return !ok || r != sp.root(sp.order[at])
}

func remedialPending(part string) Check {
	return failCheck("remedial-part", fmt.Sprintf(
		"part %s failed: declare its remedial part right after it in plan.json, with \"remedia\" (the part it remedies) and \"analisis\" (why the learner failed and what they did understand)", part))
}

// strictChecks are the strict flow's own obligations for one stage of one part.
func strictChecks(r *rules.Rules, st *State, ws, stage, part string, evidence map[string]any) []Check {
	if !r.Thresholds.StrictFlow || part == "" {
		return nil
	}
	sp := loadStrictPlan(r, st, ws)
	_, remedial := sp.remedia[part]
	switch {
	case stage == "explanation" && remedial:
		if n := len(strings.TrimSpace(sp.parts[part].Analisis)); n < minRemedialAnalysis {
			return []Check{failCheck("remedial-analysis", fmt.Sprintf(
				"remedial part %s needs its analisis in plan.json (%d characters, want at least %d): why the learner failed and what they did understand", part, n, minRemedialAnalysis))}
		}
		return []Check{passCheck("remedial-analysis", "remedial part "+part+" declares why the learner failed")}
	case stage == "quiz" && remedial:
		return []Check{freshQuiz(r, ws, sp, part)}
	case stage == "own_words":
		check, understood := ownWordsVerdict(ws, part)
		if check.Status == "PASS" && evidence != nil {
			evidence["ownWordsUnderstood"] = understood
		}
		return []Check{check}
	}
	return nil
}

// freshQuiz refuses a remedial mini-quiz that repeats a question of an earlier
// attempt of the same planned part.
func freshQuiz(r *rules.Rules, ws string, sp strictPlan, part string) Check {
	rel, _ := declQA(r, "quiz")
	own, err := loadQuizQuestions(ws, substPart(rel, part))
	if err != nil {
		return failCheck("fresh-quiz", "mini-quiz unreadable: "+err.Error())
	}
	asked := map[string]string{}
	for _, id := range sp.order {
		if id == part {
			break
		}
		if sp.root(id) != sp.root(part) {
			continue
		}
		earlier, err := loadQuizQuestions(ws, substPart(rel, id))
		if err != nil {
			continue
		}
		for _, q := range earlier {
			asked[strings.ToLower(norm(q.Enunciado))] = id
		}
	}
	for _, q := range own {
		if from, ok := asked[strings.ToLower(norm(q.Enunciado))]; ok {
			return failCheck("fresh-quiz", fmt.Sprintf(
				"question %s repeats a question of %s: a remedial mini-quiz asks new questions", q.ID, from))
		}
	}
	return passCheck("fresh-quiz", fmt.Sprintf("%d new question(s), none asked in an earlier attempt", len(own)))
}

// ownWordsVerdict reads the tutor's verdict on the learner's own words for a
// part: vuelco/<part>.json with "entendio" and its "evidencia".
func ownWordsVerdict(ws, part string) (Check, bool) {
	rel := "vuelco/" + part + ".json"
	var doc struct {
		Entendio  *bool  `json:"entendio"`
		Evidencia string `json:"evidencia"`
	}
	if err := readJSON(absPath(ws, rel), &doc); err != nil {
		return failCheck("own-words-verdict", fmt.Sprintf(
			"the tutor's verdict %s is missing or unreadable: write {\"entendio\": true|false, \"evidencia\": \"...\"} after judging the learner's own words", rel)), false
	}
	if doc.Entendio == nil {
		return failCheck("own-words-verdict", rel+" must declare entendio as true or false"), false
	}
	if strings.TrimSpace(doc.Evidencia) == "" {
		return failCheck("own-words-verdict", rel+" needs its evidencia: what in the learner's words shows (or not) that they understood"), false
	}
	if *doc.Entendio {
		return passCheck("own-words-verdict", "the tutor judged the own words understood: "+truncate(doc.Evidencia, 160)), true
	}
	return passCheck("own-words-verdict", "the tutor judged the own words not understood: "+truncate(doc.Evidencia, 160)), false
}

// strictFailure names why a strict-flow part fails at this stage, or "".
func strictFailure(r *rules.Rules, st *State, stage, part string, evidence map[string]any) string {
	if !r.Thresholds.StrictFlow || part == "" {
		return ""
	}
	switch stage {
	case "quiz":
		if !evidenceBool(evidence, "quizPassed") {
			return "the mini-quiz failed"
		}
	case "own_words":
		if understood, ok := evidence["ownWordsUnderstood"].(bool); ok && !understood {
			return "the own words show the learner did not understand"
		}
	case "feedback":
		if gap, _ := assessmentGap(r, st, stage, part); gap {
			return "a central gap persists"
		}
		if gaps := evidenceStrings(evidence, "centralConceptGaps"); len(gaps) > 0 {
			return "a laguna persists on a central concept (" + strings.Join(gaps, ", ") + ")"
		}
	}
	return ""
}

// failPart closes a strict-flow part as failed: no retry cap, the next step is
// the remedial part it owes.
func failPart(r *rules.Rules, st *State, ws, stage, part, failure string, res evalResult, checks []Check) (Report, int) {
	ps := ensurePart(st, part)
	if stage == "quiz" {
		ps.QuizAttempts = append(ps.QuizAttempts, QuizAttempt{
			Score: evidenceInt(res.evidence, "quizScore"), Passed: false, At: time.Now().UTC(),
			WrongIDs: evidenceStrings(res.evidence, "quizWrongIds"),
		})
	}
	ps.Failed = true
	ps.FailedBecause = failure
	st.PartOrder = loadStrictPlan(r, st, ws).order
	st.Counters.SuccessfulAdvances++
	if err := saveState(ws, st); err != nil {
		return errorReport(err.Error()), ExitOperational
	}
	next, nextPart, _ := frontier(r, st, ws)
	checks = append(checks, passCheck("part-failed", "part "+part+" failed: "+failure+"; it owes a remedial part"))
	return Report{Status: "accepted", Stage: stage, NextStage: next, Part: nextPart, Checks: checks, Evidence: res.evidence}, ExitOK
}

// planReceipt hashes the plan without its remedial parts: the parts whose
// "remedia" names what they remedy, the same criterion loadStrictPlan uses (#506).
func planReceipt(ws, rel string) (string, error) {
	raw, err := os.ReadFile(absPath(ws, rel))
	if err != nil {
		return "", err
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		return hashBytes(raw), nil
	}
	if parts, ok := doc["parts"].([]any); ok {
		kept := make([]any, 0, len(parts))
		for _, p := range parts {
			if m, ok := p.(map[string]any); ok {
				if rem, ok := m["remedia"].(string); ok && remedialDeclared(rem) {
					continue
				}
			}
			kept = append(kept, p)
		}
		doc["parts"] = kept
	}
	canonical, err := json.Marshal(doc)
	if err != nil {
		return "", err
	}
	return hashBytes(canonical), nil
}
