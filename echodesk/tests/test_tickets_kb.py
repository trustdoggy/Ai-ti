import unittest

from echo_desk.kb import KB_DOCS, all_kb_documents
from echo_desk.tickets import FAMILIES, FAMILY_BY_ID, build_categories, generate_tickets, quality_rubric, scripted_l2_review


class DatasetTest(unittest.TestCase):
    def test_ticket_set_shape(self):
        tickets = generate_tickets()
        self.assertEqual(len(tickets), 48)
        self.assertEqual(len({t.id for t in tickets}), 48)
        self.assertEqual(tickets[0].id, "T-1001")
        self.assertEqual(tickets[-1].id, "T-1048")
        self.assertEqual(len(FAMILIES), 12)
        for fam in FAMILIES:
            ts = [t for t in tickets if t.family_id == fam.family_id]
            self.assertEqual([t.variant for t in ts], [0, 1, 2, 3])
            self.assertTrue(ts[0].id.startswith("T-"))
            self.assertTrue(any(t.language == "ko" for t in ts), fam.family_id)
            self.assertEqual(len(fam.fix_steps), 5)
            self.assertGreaterEqual(len(fam.keywords), 5)
            self.assertIn(fam.kb_doc, KB_DOCS)
            self.assertTrue(any("가" <= ch <= "힣" for alias in fam.aliases for ch in alias), f"{fam.family_id} should have Korean aliases")
        # Every family's first instance comes before its repeats (round-robin).
        for fam in FAMILIES:
            ts = [t for t in tickets if t.family_id == fam.family_id]
            self.assertTrue(all(ts[0].id < t.id for t in ts[1:]))

    def test_categories_cover_every_family(self):
        cats = build_categories()
        names = {c["category"] for c in cats}
        self.assertEqual(names, {f.category for f in FAMILIES})
        self.assertTrue(all(c["phrases"] for c in cats))

    def test_reviewer_and_rubric(self):
        tickets = generate_tickets()
        t0 = tickets[0]
        ref = scripted_l2_review(t0)
        fam = FAMILY_BY_ID[t0.family_id]
        self.assertEqual(ref["steps"], fam.fix_steps)
        self.assertEqual(ref["title"], fam.title)
        resolution = fam.title + "\n" + "\n".join(ref["steps"])
        self.assertEqual(quality_rubric(resolution, fam.family_id), 1.0)
        self.assertLess(quality_rubric("unrelated text", fam.family_id), 0.2)

    def test_kb_documents_present(self):
        docs = all_kb_documents()
        self.assertGreaterEqual(len(docs), 9)
        for name, text in docs:
            self.assertGreater(len(text), 400, name)
            self.assertTrue(name.endswith(".md"))


if __name__ == "__main__":
    unittest.main()
