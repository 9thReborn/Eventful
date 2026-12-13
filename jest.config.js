// Plain JS on purpose: a jest.config.ts would need ts-node installed just to read the config.
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.test.ts"],
  transform: {
    // ts-jest compiles each test file on the fly. Because tsconfig has isolatedModules: true,
    // it only transpiles (fast) and skips type-checking; `npm run typecheck` does that job.
    "^.+\\.ts$": ["ts-jest", { tsconfig: "tsconfig.json" }],
  },
  setupFiles: ["<rootDir>/tests/setup-env.ts"],
  clearMocks: true,
};
