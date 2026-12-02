"""Tier A quick-check: the verdict on one model's regression run.

build.yml's Tier A loop runs `ifc_regression_main -d` on each data/*.ifc
(other than the expected IFC4X3 refusals, which the loop asserts itself)
and asks this script whether the run failed before it diffs the digest
against the golden. Extracted from the loop so the decision is testable
(test_tier_a_outcome.py).

Usage: tier_a_outcome.py <exit-code> <digest-exists 0|1> <model>
Prints the ::error:: text for a failed run, and nothing for one that may go
on to the golden diff.
"""
import sys

# ifc_regression_main's RELEASED_TOPOLOGY_EXIT_CODE (conway#818): the walk
# read a geometry after releasing its canonical topology. It can be set
# AFTER the digest was written (the main checks again at the end of the
# run), so it is checked whether or not a digest exists; a matching digest
# does not make that run a pass.
RELEASED_TOPOLOGY_EXIT_CODE = 3


def outcome(exit_code: int, digest_exists: bool, model: str) -> str:
    """The error for a failed run, or '' when it may go on to the diff.

    Any other non-zero exit with a digest still goes on to the diff, as the
    loop always did: some models exit non-zero after per-element extraction
    errors and still produce a complete digest.
    """
    if exit_code == RELEASED_TOPOLOGY_EXIT_CODE:
        return (f'{model}: the walk read a geometry after releasing its '
                'canonical topology (exit 3, conway#818; see the "Released '
                'canonical topology was read" line above).')
    if not digest_exists:
        return (f'No digest produced for {model} -- parsing or geometry '
                'extraction likely failed for this model (see log above).')
    return ''


def main() -> None:
    exit_code, digest_exists, model = sys.argv[1:4]
    print(outcome(int(exit_code), digest_exists == '1', model))


if __name__ == '__main__':
    main()
