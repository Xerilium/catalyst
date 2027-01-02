import { join } from "path";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

const config: Array<{ ignores?: string[]; files?: string[] }> = (
  await import(join(TEST_DIR, "..", "..", "eslint.config.js"))
).default;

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
