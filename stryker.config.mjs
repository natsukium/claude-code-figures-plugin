/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  // Stryker expands @stryker-mutator/* next to its own install, which pnpm
  // puts in its virtual store, apart from the runner.
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  // Stryker parses tsconfig.json with the TypeScript 5 API to rebase paths
  // that leave the sandbox, and that API is gone in TypeScript 7. Ours extends
  // a file inside the project, so naming a file that does not exist skips it.
  tsconfigFile: 'stryker-skips-tsconfig-rewrite.json',
  // lib/ holds the pure modules, whose tests are the Vitest specs; so are
  // these hooks modules'. The engine tests do kill mutants of the rest, but
  // Stryker's mutant switch does not reach code the engine loads, so every
  // such mutant would be reported as surviving.
  mutate: ['lib/**/*.ts', 'hooks/pipeline/**/*.ts', 'hooks/renderers/index.ts', 'hooks/renderers/pele.ts'],
  reporters: ['clear-text', 'html'],
  coverageAnalysis: 'perTest',
}
