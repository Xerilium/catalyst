/**
 * Tests for the what-if input cell rendering in `catalyst run --what-if`.
 */

import { formatWhatIfInput } from "../../../src/cli/commands/run";

describe("formatWhatIfInput", () => {
  /** @req FR:cli-engine/run.what-if */
  it("shows the bound value with its type", () => {
    expect(
      formatWhatIfInput({ name: "pr-number", type: "number", value: 1143 }),
    ).toBe("1143 (number)");
  });

  /** @req FR:cli-engine/run.what-if */
  it("shows strings unquoted and objects as JSON", () => {
    expect(formatWhatIfInput({ name: "l", type: "string", value: "x" })).toBe(
      "x (string)",
    );
    expect(
      formatWhatIfInput({ name: "o", type: "object", value: { a: 1 } }),
    ).toBe('{"a":1} (object)');
  });

  /** @req FR:cli-engine/run.what-if */
  it("shows only the type when the input is unbound", () => {
    expect(formatWhatIfInput({ name: "u", type: "string" })).toBe(
      "u".replace("u", "string"),
    );
  });
});
