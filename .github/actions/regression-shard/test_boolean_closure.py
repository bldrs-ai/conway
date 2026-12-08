"""Tests for boolean_closure.py, the boolean closure gate's decisions."""
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import boolean_closure as bc  # noqa: E402


def counts(compositions=4, open_operands=0, open_=1, kernel_open=1,
           open_edges=6, non_manifold_edges=0):
    return {'compositions': compositions, 'open_operands': open_operands,
            'open': open_, 'kernel_open': kernel_open,
            'open_edges': open_edges, 'non_manifold_edges': non_manifold_edges}


class ParseTest(unittest.TestCase):

    def test_reads_the_runner_line(self):
        out = ('Current File: x\n[boolean-diagnostics] w.ifc: compositions=3 '
               'open-operands=1 open=2 kernel-open=1 open-edges=12 '
               'non-manifold-edges=4\nDone\n')
        self.assertEqual(bc.parse_output(out),
                         counts(3, 1, 2, 1, 12, 4))

    def test_no_line_is_none(self):
        self.assertIsNone(bc.parse_output('Couldn\'t extract geometry\n'))

    def test_a_build_without_the_check_raises(self):
        with self.assertRaises(RuntimeError):
            bc.parse_output(bc.UNAVAILABLE + '\n')


class CompareTest(unittest.TestCase):

    def test_match_passes(self):
        self.assertEqual(bc.compare({'m': counts()}, {'m': counts()}), [])

    def test_ungated_columns_may_move(self):
        self.assertEqual(
            bc.compare({'m': counts()},
                       {'m': counts(open_edges=40, open_operands=2, open_=3)}),
            [])

    def test_more_kernel_open_fails_as_a_regression(self):
        [e] = bc.compare({'m': counts()}, {'m': counts(kernel_open=2)})
        self.assertIn('kernel_open 1 -> 2', e)
        self.assertIn('regression', e)

    def test_fewer_kernel_open_fails_until_the_expectation_is_lowered(self):
        [e] = bc.compare({'m': counts()}, {'m': counts(kernel_open=0)})
        self.assertIn('lower the expectation', e)

    def test_dropped_compositions_fail(self):
        [e] = bc.compare({'m': counts()}, {'m': counts(compositions=2)})
        self.assertIn('cuts were skipped', e)

    def test_a_failed_run_fails(self):
        [e] = bc.compare({'m': counts()}, {'m': None})
        self.assertIn('no boolean totals', e)

    def test_a_model_missing_from_the_run_fails(self):
        [e] = bc.compare({'m': counts()}, {})
        self.assertIn('m: no boolean totals', e)


class CsvTest(unittest.TestCase):

    def test_round_trip_keeps_the_comment_header(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = str(Path(tmp) / 'e.csv')
            bc.write_csv(path, {'b/m.ifc': counts()}, '# why\n')
            self.assertEqual(bc.leading_comments(path), '# why\n')
            self.assertEqual(bc.read_csv(path), {'b/m.ifc': counts()})

    def test_report_marks_moved_counts(self):
        table = bc.report({'d/m.ifc': counts()},
                          {'d/m.ifc': counts(kernel_open=3)})
        self.assertIn('`m.ifc`', table)
        self.assertIn('**1 -> 3**', table)


if __name__ == '__main__':
    unittest.main()
