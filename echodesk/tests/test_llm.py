import os
import unittest

from echo_desk.agents import build_classify_request, build_resolve_request, build_review_request
from echo_desk.llm import (
    DeterministicReasoner,
    LLMRequest,
    OpenAICompatibleReasoner,
    _extract_fix_steps,
    count_tokens,
    parse_json_block,
)
from echo_desk.tickets import generate_tickets, scripted_l2_review


class TokenAndReasonerTest(unittest.TestCase):
    def test_count_tokens(self):
        self.assertEqual(count_tokens(""), 0)
        self.assertGreater(count_tokens("EU checkout fails with 3DS timeout."), 5)
        self.assertGreater(count_tokens("EU 카드 결제 실패"), 5)

    def test_parse_json_block(self):
        self.assertEqual(parse_json_block('{"a": 1}'), {"a": 1})
        self.assertEqual(parse_json_block('Here you go:\n```json\n{"a": 2}\n```'), {"a": 2})
        self.assertEqual(parse_json_block('prefix {"a": 3} suffix'), {"a": 3})
        self.assertEqual(parse_json_block("no json here"), {})

    def test_classify_uses_ticket_text(self):
        tickets = generate_tickets()
        r = DeterministicReasoner()
        for ticket, expected in ((tickets[0], "Payments"), (tickets[1], "Billing"), (tickets[3], "Auth"), (tickets[7], "Data"), (tickets[9], "Email"), (tickets[10], "API"), (tickets[11], "Mobile")):
            res = r.complete(build_classify_request(ticket))
            self.assertEqual(res.json()["category"], expected, ticket.id)
            self.assertGreater(res.input_tokens, 0)
            self.assertGreater(res.output_tokens, 0)

    def test_resolve_reuses_learning_and_drafts_without_it(self):
        tickets = generate_tickets()
        t = tickets[0]
        ref = scripted_l2_review(t)
        learning = "[Learning] " + ref["title"] + "\nApproved fix:\n" + "\n".join(f"{i}. {s}" for i, s in enumerate(ref["steps"], 1))
        learning_block = {"source": "memory", "id": "mem_1", "text": learning, "score": 0.9, "metadata": {"kind": "learning", "status": "approved", "learning_id": "mem_1"}}
        reuse = DeterministicReasoner().complete(build_resolve_request(t, [learning_block], "ctx", 0.6)).json()
        self.assertTrue(reuse["reused"])
        self.assertFalse(reuse["escalated"])
        self.assertEqual(reuse["steps"], ref["steps"])
        self.assertIn("mem_1", reuse["resolution"])

        kb_block = {"source": "knowledge_base", "id": "kb_psd2_sca_retry.md", "text": "## L1 runbook\n1. Check the gateway log for E-3DS-01.\n2. Escalate to Billing Ops with order ID.\n", "score": 0.8, "metadata": {}}
        draft = DeterministicReasoner().complete(build_resolve_request(t, [kb_block], "ctx", 0.6)).json()
        self.assertFalse(draft["reused"])
        self.assertTrue(draft["escalated"])
        self.assertEqual(len(draft["steps"]), 2)
        self.assertIn("pending L2 verification", draft["resolution"])

        # A low-score learning is not reused.
        low = dict(learning_block, score=0.2)
        low_res = DeterministicReasoner().complete(build_resolve_request(t, [low], "ctx", 0.6)).json()
        self.assertFalse(low_res["reused"])

    def test_extract_fix_steps_and_review_request(self):
        text = "[Learning] X\nApproved fix:\n1. Do A.\n2. Do B.\nVerification: approved.\n"
        self.assertEqual(_extract_fix_steps(text), ["Do A.", "Do B."])
        t = generate_tickets()[0]
        ref = scripted_l2_review(t)
        from echo_desk.agents import ReviewDecision

        dec = ReviewDecision(approved=True, steps=ref["steps"], title=ref["title"], aliases=ref["aliases"], root_cause=ref["root_cause"], note=ref["note"], reviewer="L2")
        res = DeterministicReasoner().complete(build_review_request(t, dec, ref["steps"]))
        self.assertEqual(res.json()["text"], ref["note"])

    def test_openai_compatible_from_env(self):
        keys = ("ECHODESK_LLM_BASE_URL", "ECHODESK_LLM_API_KEY", "ECHODESK_LLM_MODEL")
        saved = {k: os.environ.get(k) for k in keys}
        try:
            for k in keys:
                os.environ.pop(k, None)
            self.assertIsNone(OpenAICompatibleReasoner.from_env())
            os.environ["ECHODESK_LLM_BASE_URL"] = "https://example.invalid/v1"
            os.environ["ECHODESK_LLM_API_KEY"] = "test"
            os.environ["ECHODESK_LLM_MODEL"] = "test-model"
            inst = OpenAICompatibleReasoner.from_env()
            self.assertIsNotNone(inst)
            self.assertEqual(inst.model, "test-model")
            self.assertEqual(inst.base_url, "https://example.invalid/v1")
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_prompt_text_and_request(self):
        req = LLMRequest(messages=[{"role": "system", "content": "a"}, {"role": "user", "content": "b"}])
        self.assertIn("[user] b", req.prompt_text())


if __name__ == "__main__":
    unittest.main()
