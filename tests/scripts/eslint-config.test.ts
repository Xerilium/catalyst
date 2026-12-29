import { join } from "path";

const config: Array<{ ignores?: string[]; files?: string[] }> = require(
  join(__dirname, "..", "..", "eslint.config.js"),
);

describe("eslint config", () => {
  it("ignores gitignored build output emitted into src/", () => {
    // tsc emits .js beside the .ts sources (outDir: ./src); linting it fails
    // because the TypeScript plugin is not registered for .js files.
    const globalIgnores = config
      .filter((c) => c.ignores && c.files === undefined)
      .flatMap((c) => c.ignores ?? []);
    expect(globalIgnores).toContain("src/**/*.js");
  });
});
