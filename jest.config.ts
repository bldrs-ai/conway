/*
 * For a detailed explanation regarding each configuration property and type check, visit:
 * https://jestjs.io/docs/configuration
 */
import type {Config} from 'jest';

const config: Config = {
  // All imported modules in your tests should be mocked automatically
  // automock: false,

  extensionsToTreatAsEsm: ['.ts'],

  // Stop running tests after `n` failures
  // bail: 0,

  // The directory where Jest should store its cached dependency information
  // cacheDirectory: "C:\\Users\\cstok\\AppData\\Local\\Temp\\jest",

  // Automatically clear mock calls, instances, contexts and results before every test
  clearMocks: true,

  // Indicates whether the coverage information should be collected while executing the test
  collectCoverage: true,

  // An array of glob patterns indicating a set of files for which coverage information should be collected
  // collectCoverageFrom: undefined,

  // The directory where Jest should output its coverage files
  coverageDirectory: "coverage",

  // An array of regexp pattern strings used to skip coverage collection
  // coveragePathIgnorePatterns: [
  //   "\\\\node_modules\\\\"
  // ],

  // Indicates which provider should be used to instrument code for coverage
  // coverageProvider: "babel",

  // A list of reporter names that Jest uses when writing coverage reports
  // coverageReporters: [
  //   "json",
  //   "text",
  //   "lcov",
  //   "clover"
  // ],

  // An object that configures minimum threshold enforcement for coverage results
  // coverageThreshold: undefined,

  // A path to a custom dependency extractor
  // dependencyExtractor: undefined,

  // Make calling deprecated APIs throw helpful error messages
  // errorOnDeprecated: false,

  // The default configuration for fake timers
  // fakeTimers: {
  //   "enableGlobally": false
  // },

  // Force coverage collection from ignored files using an array of glob patterns
  // forceCoverageMatch: [],

  // A path to a module which exports an async function that is triggered once before all test suites
  // globalSetup: undefined,

  // A path to a module which exports an async function that is triggered once after all test suites
  // globalTeardown: undefined,

  // A set of global variables that need to be available in all test environments
  // globals: {},

  // The maximum amount of workers used to run your tests. Can be specified as % or a number. E.g. maxWorkers: 10% will use 10% of your CPU amount + 1 as the maximum worker number. maxWorkers: 2 will use a maximum of 2 workers.
  // maxWorkers: "50%",

  // An array of directory names to be searched recursively up from the requiring module's location
  // moduleDirectories: [
  //   "node_modules"
  // ],

  // An array of file extensions your modules use
  moduleFileExtensions: [
     "js",
  //   "mjs",
  //   "cjs",
  //   "jsx",
  //   "ts",
  //   "tsx",
  //   "json",
  //   "node"
   ],

  // A map from regular expressions to module names or to arrays of module names that allow to stub out resources with a single module
  // moduleNameMapper: {},

  // An array of regexp pattern strings, matched against all module paths before considered 'visible' to the module loader
  modulePathIgnorePatterns: ["external"],

  // Activates notifications for test results
  // notify: false,

  // An enum that specifies notification mode. Requires { notify: true }
  // notifyMode: "failure-change",

  // A preset that is used as a base for Jest's configuration
  // preset: undefined,

  // Run tests from one or more projects
  // projects: undefined,

  // Use this configuration option to add custom reporters to Jest
  // reporters: undefined,

  // Automatically reset mock state before every test
  // resetMocks: false,

  // Reset the module registry before running each individual test
  // resetModules: false,

  // A path to a custom resolver
  // resolver: undefined,

  // Automatically restore mock state and implementation before every test
  // restoreMocks: false,

  // The root directory that Jest should scan for tests and modules within
  // rootDir: undefined,

  // A list of paths to directories that Jest should use to search for files in
  // roots: [
  //   "<rootDir>"
  // ],

  // Allows you to use a custom runner instead of Jest's default test runner
  // runner: "jest-runner",

  // Run the suite on the single-thread conway-geom wasm. The MT build eagerly
  // spawns a pthread pool per initialize() that is never terminated, which
  // is what made the full suite OOM (bldrs-ai/conway#724, real fix tracked
  // in #726). A setupFile rather than an env var on the `test` script so it
  // applies to every way of invoking jest, and stays inside the Jest sandbox
  // instead of leaking into child processes or benchmarks.
  // See jest.single-thread.setup.js.
  setupFiles: ['<rootDir>/jest.single-thread.setup.js'],

  // A list of paths to modules that run some code to configure or set up the testing framework before each test
  // setupFilesAfterEnv: [],

  // The number of seconds after which a test is considered as slow and reported as such in the results.
  // slowTestThreshold: 5,

  // A list of paths to snapshot serializer modules Jest should use for snapshot testing
  // snapshotSerializers: [],

  // The test environment that will be used for testing
  // testEnvironment: "jest-environment-node",

  // Options that will be passed to the testEnvironment
  // testEnvironmentOptions: {},

  // Adds a location field to test results
  // testLocationInResults: false,

  // The glob patterns Jest uses to detect test files
  testMatch: [
    '**/compiled/**/*.test.js',
  ],

  // An array of regexp pattern strings that are matched against all test paths, matched tests are skipped
  //
  // Both entries are load-bearing, and the first one was not doing anything
  // before: it was written Windows-style (backslash-delimited), so it never
  // matched a POSIX path and node_modules was never actually excluded.
  //
  // The second matters because `testMatch` globs `**/compiled/**` from the
  // repo root, and every per-agent git worktree under `.claude/worktrees/`
  // carries its own `compiled/` tree. Without this, `yarn test` runs the
  // whole suite once per worktree present -- with several checked out that is
  // enough to wedge the husky pre-commit hook for over an hour, or OOM it.
  // `.claude/` is gitignored (see "Ignore the per-agent worktree scaffolding
  // under .claude/"); those copies are stale by construction and are never
  // the code under test.
  //
  // Anchored at <rootDir> so it excludes the worktrees UNDER this checkout
  // and not the checkout itself. Unanchored, it also matched a worktree's own
  // path (`.../.claude/worktrees/<name>/compiled/...`), so `yarn test` inside
  // a worktree found no tests and exited 1, and the pre-commit hook could
  // never pass there.
  testPathIgnorePatterns: [
     "/node_modules/",
     "<rootDir>/\\.claude/"
  ],

  // The regexp pattern or array of patterns that Jest uses to detect test files
  // testRegex: [],

  // This option allows the use of a custom results processor
  // testResultsProcessor: undefined,

  // This option allows use of a custom test runner
  // testRunner: "jest-circus/runner",

  // A map from regular expressions to paths to transformers
  // transform: undefined,

  // An array of regexp pattern strings that are matched against all source file paths, matched files will skip transformation
  transformIgnorePatterns: [
   "/node_modules/(?![@autofiy/autofiyable|@autofiy/property]).+\\.js$",
   "/node_modules/(?![@autofiy/autofiyable|@autofiy/property]).+\\.ts$",
   "/node_modules/(?![@autofiy/autofiyable|@autofiy/property]).+\\.tsx$",
   "/node_modules/*",
   "/dependencies/*"
  ],

  transform: {
   "^.+\\.js$": 'babel-jest'
  },

  // An array of regexp pattern strings that are matched against all modules before the module loader will automatically return a mock for them
  // unmockedModulePathPatterns: undefined,

  // Indicates whether each individual test should be reported during the run
  // verbose: undefined,

  // An array of regexp patterns that are matched against all source file paths before re-running tests in watch mode
  // watchPathIgnorePatterns: [],

  // Whether to use watchman for file crawling
  // watchman: true,

  // Default timeout (ms) for tests and hooks. WASM init in beforeAll
  // routinely exceeds the 5s jest default on cold start.
  testTimeout: 30000,

  // Recycle a worker between suites once its heap passes this (conway#770).
  // Jest reuses a worker across suites, and on main the worker that ends on
  // ifc4x3_step_model.test.js reached V8's ~2 GB default heap limit and died
  // ("Reached heap limit", after a Mark-Compact at 2016 MB), failing the
  // suite and with it every pre-commit hook, while the file alone peaks at
  // 290 MB. What the earlier suites retain is not known yet (#770); this
  // only keeps one worker from carrying it into the next suite. 1 GB is
  // about three times the ifc4x3 suite's own peak (290 MB alone, 411 MB
  // in-band after two AP214 suites, --logHeapUsage), so a worker is
  // recycled only after it has carried several suites' worth. Jest ignores
  // the option in-band (`--runInBand` / `-i`), and with it set a run of a
  // single file forks a worker instead of running in the parent process.
  workerIdleMemoryLimit: '1GB',
}

export default config
