/**
 * Exit status for a CLI or regression run whose walk read a geometry after
 * `IfcGeometryExtraction.releaseCanonicalTopology` released it
 * (conway#818). It gets its own code so the run fails outright rather than
 * passing with a changed digest, and so the regression batch can name the
 * cause in failed.csv ({@link RELEASED_TOPOLOGY_FAILURE_REASON}).
 *
 * In a module of its own so the batch can import it without loading the
 * extractor.
 */
export const RELEASED_TOPOLOGY_EXIT_CODE = 3

/** failed.csv's reason column for {@link RELEASED_TOPOLOGY_EXIT_CODE}. */
export const RELEASED_TOPOLOGY_FAILURE_REASON = 'released-topology'
