"""Tests for tier_a_outcome.py, the Tier A loop's per-model verdict."""
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import tier_a_outcome  # noqa: E402


class OutcomeTest(unittest.TestCase):

    def test_clean_run_goes_on_to_the_diff(self):
        self.assertEqual(tier_a_outcome.outcome(0, True, 'm.ifc'), '')

    def test_other_nonzero_exit_with_a_digest_goes_on_to_the_diff(self):
        self.assertEqual(tier_a_outcome.outcome(1, True, 'm.ifc'), '')

    def test_no_digest_fails_as_before(self):
        self.assertIn('No digest produced for m.ifc',
                      tier_a_outcome.outcome(1, False, 'm.ifc'))

    def test_exit_3_without_a_digest_names_the_gate(self):
        text = tier_a_outcome.outcome(3, False, 'm.ifc')
        self.assertIn('conway#818', text)
        self.assertNotIn('extraction likely failed', text)

    def test_exit_3_with_a_digest_still_fails(self):
        # The end-of-run check exits 3 after the digest is written.
        self.assertIn('conway#818', tier_a_outcome.outcome(3, True, 'm.ifc'))

    def test_cli(self):
        def run(*args):
            return subprocess.run(
                [sys.executable, str(HERE / 'tier_a_outcome.py'), *args],
                check=True, capture_output=True, text=True).stdout.strip()
        self.assertEqual(run('0', '1', 'm.ifc'), '')
        self.assertIn('conway#818', run('3', '1', 'm.ifc'))
        self.assertIn('No digest produced', run('2', '0', 'm.ifc'))


if __name__ == '__main__':
    unittest.main()
