import unittest

from echo_desk.agents import EchoDeskPipeline, PipelineConfig, ReviewDecision, ScriptedReviewer
from echo_desk.llm import DeterministicReasoner
from echo_desk.meko import LocalMeko, normalize_results
from echo_desk.store import SQLiteStore
from echo_desk.tickets import generate_tickets, quality_rubric


def _pipeline(threshold=0.60):
    meko = LocalMeko(":memory:")
    store = SQLiteStore(":memory:")
    pipeline = EchoDeskPipeline.bootstrap(meko, store, DeterministicReasoner(), config=PipelineConfig(reuse_threshold=threshold))
    return pipeline, meko, store


class PipelineTest(unittest.TestCase):
    def test_bootstrap_seeds_kb_and_datapack(self):
        pipeline, meko, _ = _pipeline()
        desc = meko.datapack_describe(pipeline.datapack_id)
        self.assertEqual(desc["name"], "support-agents")
        self.assertGreaterEqual(desc["knowledge_count"], 9)
        hits = meko.knowledgebase_search("EU checkout 3DS timeout", pipeline.datapack_id)["results"]
        self.assertEqual(hits[0]["filename"], "kb_psd2_sca_retry.md")

    def test_human_in_the_loop_first_time_then_reuse(self):
        pipeline, meko, store = _pipeline()
        tickets = {t.id: t for t in generate_tickets()}
        reviewer = ScriptedReviewer()

        # First-time ticket: investigated, no learning is stored before the human decides.
        first = pipeline.handle_ticket(tickets["T-1001"], reviewer=None)
        self.assertFalse(first.resolved)
        self.assertFalse(first.reused)
        self.assertEqual(first.stage, "first_time")
        self.assertEqual(first.escalations, 1)
        pending = pipeline.pending_reviews()
        self.assertEqual(len(pending), 1)
        review = store.get_review(pending[0])
        self.assertEqual(review.status, "pending")
        self.assertEqual(store.get_ticket("T-1001").status, "pending_review")
        # No shared learning exists yet.
        shared = [h for h in normalize_results(meko.memory_search("3DS timeout", pipeline.datapack_id, agent_id="triage-agent", limit=20), "memory")]
        self.assertEqual(shared, [])
        actions = [e.action for e in first.events]
        self.assertEqual(actions[0], "triage")
        self.assertIn("resolve_investigate", actions)
        self.assertIn("request_review", actions)
        self.assertNotIn("save_learning", actions)

        # The human approves -> escalation agent saves + promotes the learning, knowledge agent verifies the gap.
        ref = review.l2_reference
        closed = pipeline.resolve_review(pending[0], "approve", decided_by="Test Lead", steps=ref["steps"], note="verified")
        self.assertTrue(closed.resolved)
        self.assertFalse(closed.reused)
        self.assertEqual(closed.escalations, 1)
        self.assertTrue(closed.learning_id.startswith("mem_"))
        self.assertGreaterEqual(closed.quality, 0.8)
        closed_actions = [e.action for e in closed.events]
        self.assertIn("save_learning", closed_actions)
        self.assertIn("verify_gap", closed_actions)
        self.assertEqual(closed.events[-1].details["verify"]["outcome"], "improved")
        self.assertGreater(closed.events[-1].details["verify"]["after"], closed.events[-1].details["verify"]["before"])

        rec = meko.memory_get_by_id(closed.learning_id, pipeline.datapack_id, agent_id="triage-agent")
        self.assertTrue(rec["promoted"])
        self.assertEqual(rec["metadata"]["status"], "approved")
        self.assertEqual(rec["metadata"]["kind"], "learning")
        self.assertEqual(store.get_ticket("T-1001").status, "resolved")

        # Repeat ticket (paraphrased chat) -> triage finds the learning and the resolver reuses it.
        repeat = pipeline.handle_ticket(tickets["T-1013"], reviewer=None)
        self.assertTrue(repeat.resolved)
        self.assertTrue(repeat.reused)
        self.assertEqual(repeat.stage, "repeat")
        self.assertEqual(repeat.escalations, 0)
        self.assertEqual(repeat.learning_id, closed.learning_id)
        self.assertEqual(repeat.steps, 2)  # triage + resolver only
        self.assertEqual(pipeline.pending_reviews(), [])
        self.assertGreaterEqual(repeat.quality, 0.8)
        reuse_event = [e for e in repeat.events if e.action == "resolve_reuse"][0]
        self.assertIn("Reused approved learning", reuse_event.details["resolution"])
        self.assertEqual(repeat.total_tokens, sum(e.input_tokens + e.output_tokens for e in repeat.events))
        self.assertLess(repeat.total_tokens, closed.total_tokens)

        # Meko traces: every agent turn has a saved conversation message with reasoning + plan.
        convs = meko.conversation_list(pipeline.datapack_id)["conversations"]
        self.assertGreaterEqual(len(convs), 4)
        triage_conv = [c for c in convs if c["session_id"] == "T-1001:triage"][0]
        got = meko.conversation_get(triage_conv["conversation_id"], pipeline.datapack_id)
        self.assertEqual(len(got["messages"]), 1)
        self.assertTrue(got["messages"][0]["reasoning"])
        self.assertIn("context_search", got["messages"][0]["plan"])
        # token usage recorded per turn
        self.assertGreaterEqual(meko.datapack_describe(pipeline.datapack_id)["token_usage_events"], 4)

    def test_scripted_reviewer_full_run_has_no_misroutes(self):
        pipeline, meko, store = _pipeline()
        tickets = generate_tickets()
        reviewer = ScriptedReviewer()
        outcomes = [pipeline.handle_ticket(t, reviewer=reviewer) for t in tickets]
        variants = {t.id: t.variant for t in tickets}
        self.assertEqual(len(outcomes), 48)
        for o in outcomes:
            self.assertTrue(o.resolved, o.ticket_id)
            self.assertGreaterEqual(o.quality, 0.8, f"{o.ticket_id} quality {o.quality}")
            if variants[o.ticket_id] == 0:
                self.assertFalse(o.reused, f"first-time ticket {o.ticket_id} was wrongly reused")
                self.assertEqual(o.stage, "first_time")
                self.assertEqual(o.escalations, 1)
            else:
                self.assertTrue(o.reused, f"repeat {o.ticket_id} was not reused")
                self.assertEqual(o.escalations, 0)
        firsts = [o for o in outcomes if o.stage == "first_time"]
        repeats = [o for o in outcomes if o.stage == "repeat"]
        self.assertEqual(len(firsts), 12)
        self.assertEqual(len(repeats), 36)
        self.assertLess(sum(o.total_tokens for o in repeats) / len(repeats), sum(o.total_tokens for o in firsts) / len(firsts))
        status = meko.selflearning_status(pipeline.datapack_id)
        self.assertEqual(status["searches"], 48)
        self.assertGreaterEqual(status["bands"]["high"], 30)

    def test_rejection_stores_nothing(self):
        pipeline, meko, store = _pipeline()
        tickets = {t.id: t for t in generate_tickets()}
        first = pipeline.handle_ticket(tickets["T-1001"], reviewer=None)
        rid = pipeline.pending_reviews()[0]
        out = pipeline.resolve_review(rid, "reject", decided_by="Test Lead", note="not verified")
        self.assertFalse(out.resolved)
        self.assertIn("review_rejected", [e.action for e in out.events])
        self.assertEqual(store.get_ticket("T-1001").status, "open")
        shared = meko.memory_search("3DS timeout", pipeline.datapack_id, agent_id="triage-agent", limit=20)["results"]
        self.assertEqual(shared, [])
        again = pipeline.handle_ticket(tickets["T-1013"], reviewer=None)
        self.assertFalse(again.reused)
        self.assertFalse(again.resolved)
        self.assertEqual(again.escalations, 1)

    def test_custom_human_edit_is_saved_as_learning(self):
        pipeline, meko, store = _pipeline()
        tickets = {t.id: t for t in generate_tickets()}
        pipeline.handle_ticket(tickets["T-1002"], reviewer=None)  # DUPLICATE-CHARGE
        rid = pipeline.pending_reviews()[0]
        custom_steps = [
            "Confirm two captured payments on the invoice in Billing -> Invoices.",
            "Void the second payment (CHG-DUP-02) in the gateway and reply with the refund reference.",
        ]
        out = pipeline.resolve_review(rid, "approve", decided_by="Human L2", steps=custom_steps, note="Edited by L2")
        self.assertTrue(out.resolved)
        rec = meko.memory_get_by_id(out.learning_id, pipeline.datapack_id, agent_id="triage-agent")
        self.assertIn("Void the second payment (CHG-DUP-02)", rec["text"])
        self.assertEqual(rec["metadata"]["approved_by"], "Human L2")


if __name__ == "__main__":
    unittest.main()
