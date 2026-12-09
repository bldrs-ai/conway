## Regression Testing

Conway has a built in regression testing framework that is designed to be run as a batch process for release checking, but also supports spot and verbose output to track down where regressions are.

### CI tiering

CI runs the framework at four escalating scopes, so full-corpus cost is paid once per release instead of per push:

1. **Every ready PR / merge** — unit tests plus the in-repo `data/` goldens (Tier A in `build.yml`), and three public coverage digest shards on free `ubuntu-24.04` (see `regression/shards/README.md`). A listed model that fails to parse blocks the PR; digest *changes* are informational and reviewed via the visual diff.
2. **Merge to `main`, `rc-*`, or a manual dispatch with `run_private_shards` on** — additionally the seven private headline shards (`PSB900`, `D3D224`, `ILNA250`, `DOWA418`, `O10`, `BLSN282`, `AHMAC555` — codes, not filenames; the mapping lives in the private corpus). They are off the PR path because a public repo's Actions cache is fork-readable, so they cannot be cached and cost ~2.6 GB of private LFS per run; paying that per landed change rather than per push is the trade, and it means a headline regression surfaces at merge rather than at review.
3. **Release candidate (`rc-*` tag)** — `rc-regression.yml` runs the batch over the **entire public and private corpora**, goes red on any failure, and opens a baseline PR in each test-models repo. That PR's diff is the release's regression report; merging it blesses the baselines so they track releases exactly.
4. **Perf** — the headless-three benchmarks also run per `rc-*` tag (`perf-three-*` in `build.yml`); timings from the parallel smoke batch are contended and only a coarse signal.

### Models that don't load correctly

Every corpus model that doesn't load correctly has an **open issue in its corpus repo** ([test-models](https://github.com/bldrs-ai/test-models/issues) or test-models-private), linked to the conway or Share issue that tracks the cause. That covers a `failed.csv` row, a line in `zero_geometry_allowlist.txt`, an `errors.csv` row, and a wrong render seen in the visual diff. The corpus issue is how someone working on a model finds out that it's known and where the fix lives. The engine issue is where the fix gets done.

- **Title** the corpus issue with the model's repo path and a short symptom, e.g. `ifc/thatopen/ifcfiles/ISSUE_171_IfcSurfaceCurveSweptAreaSolid.ifc: parapet, cornices and plinth only partly drawn`. Several models in one directory with one cause can share an issue.
- **Engine issues are per root cause**, not per model. They list the corpus issues that point at them.
- **Private models** are never named in a public repo, conway included. Refer to them by shard code (`regression/shards/`) or as "a private-corpus model", and to their corpus issues as `test-models-private#N`.
- **Recording a known failure goes with the issue.** A `failed.csv` row added by hand so the rc can bless, or a line in `zero_geometry_allowlist.txt`, lands together with the corpus issue and its engine issue, never instead of them. Close the corpus issue when a bless drops the model's row or line.

 ### Individual models

Conway can run produce regression dump output, designed to be diffed against the dumps of previous versions. This is done by the individual regression testing console application, which has a manifest digest mode (which produces a CSV hash manifest of all the curve, profile and mesh components of an IFC file) and a verbose mode (produces OBJ files for all the same components in a directory).

It can be run with:

```

node --experimental-specifier-resolution=node ./compiled/src/ifc/ifc_regression_main.js -d <ifc file path> [output path]

node --experimental-specifier-resolution=node ./compiled/src/ifc/ifc_regression_main.js -v <ifc file path> [output path]

node --experimental-specifier-resolution=node ./compiled/src/ifc/ifc_regression_main.js -d -v <ifc file path> [output path]

```

The digest (-d) or verbose OBJ modes (-v) can be run separately or together. The output path is optional and is otherwise the ifc file path without the ".ifc" extension. For verbose mode a folder with "_obj" appended will be used for the output, and for the digest mode, the ".csv" extension will be appended to the output path.

Digests for IFC files are stably sorted (by Express ID) and have SHA1 hashes for the individual pieces of geometry produced by Conway, including curves, meshes, profiles and materials, as well as the type and references for the operands for boolean operators, and if the particular element is a void. For an example, check out the manifest of the index.ifc file from the [test models repository](https://github.com/bldrs-ai/test-models) [here](test_models/index.csv).

### Batch Mode

There is a batch mode console application that is used for batch mode testing that is expected to be run on repositories of test models and have its results put into the regression baselines folder (the regression folder in the repository), with a sub-folder per set of baselines. The regression baseline application is designed to be run from the Conway repository root.

The batch mode only runs regressions in digest mode, putting them into the output folder, and then creates a master manifest/digest, in a stable sorted order, with a hash of each digest and the corresponding model name. The batch mode also creates an errors manifest, containing the logged errors and counts for each file that has been run.

After this, it also runs a diff using git against the previous version (or one specified by a git commit reference such as a commit hash, tag or branch head) of the folder to create a changes csv file that summarizes the number of changed lines in each digest/manifest. In addition to this there is a "dry run" mode which will roll back the changes to the manifests after producing the changes file. This can be used for running regression tests after making changes before commit. 

The batch app can be run like so: 

```
node --experimental-specifier-resolution=node .\compiled\src\ifc\ifc_regression_batch_main.js [options...] <input IFC file> <output folder>
```
Here are the options:

 1. Setting a commit diff target (_--target_ or _-t_ &lt;commit reference&gt;)
 2. Dry run mode (_--dryrun_ or _-d_)
 3. Set the changes file output path (_--changes_ or _-c_ &lt;file path without csv extension&gt;)
 4. Exclusion regex filter that filters out files from being processed (_--exclude_ or _-e_ &lt;regex&gt;).
 5. Aggregate performance CSV output (_--perf_ &lt;output path&gt;). Each model emits a one-row `parseTimeMs / geometryTimeMs / totalTimeMs / rssMb / heapUsedMb / heapTotalMb` row; the batch sorts by file name and writes them all to this path. Disabled when unset. The output path should live outside the regression folder so machine-specific timings don't get picked up by the git-diff step.

Assuming you have the test models repository checked out in the cloned in the same parent folder as the conway repository, here would be an example of how to run regression on an the repo, putting the regression baselines in the correct place, as well as creating a custom change file, for a release. This assumes there is a tag (conway-0.1.596) in this case for the release, and that there is a new release for history that will be 0.2.597.

```
node --experimental-specifier-resolution=node ./compiled/src/ifc/ifc_regression_batch_main.js -e "sp-.*\.ifc" -t conway-0.1.596 -c ./regression/history/test-models-conway-0.2.597-vs-conway-0.1.596 ../test-models ./regression/test_models
```

