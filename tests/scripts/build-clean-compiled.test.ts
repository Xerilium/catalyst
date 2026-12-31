import * as fs from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { removeCompiled } from "../../scripts/clean-compiled";

describe("build clean", () => {
  // @req FR:devops-build/build.clean.compiled
  it("removes compiled output beside a source file, and nothing else", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "clean-compiled-"));
    const put = (f: string) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), ""); };
    const keep = ["a/x.ts", "a/hand.js", "a/types.d.ts", "a/y.tsx"];
    const gone = ["a/x.js", "a/x.js.map", "a/x.d.ts", "a/x.d.ts.map", "a/y.js"];
    [...keep, ...gone].forEach(put);
    removeCompiled(dir);
    expect(fs.readdirSync(path.join(dir, "a")).sort()).toEqual(keep.map((f) => f.slice(2)).sort());
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
