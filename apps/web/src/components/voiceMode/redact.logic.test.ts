import { describe, expect, it } from "vite-plus/test";

import { maskSecrets, redact, redactClip } from "./redact.logic";

describe("redact", () => {
  it("masks, then clips to at most the limit with a mark", () => {
    expect(redact("short", 10)).toBe("short");
    expect(redactClip("x".repeat(50), 10)).toEqual({
      text: `${"x".repeat(9)}…`,
      clipped: true,
    });
    expect(redact("API_KEY=sk-synthetic-1 then more text", 200)).toBe("API_KEY=••• then more text");
    // A value longer than the limit is masked before the cut.
    expect(redact("token=abcdefghijklmnop", 12)).toBe("token=•••");
  });

  it("masks only twice the limit, and marks text cut before masking", () => {
    // Masking shrinks the first 20 characters to fit, but the rest was cut.
    const text = `token=${"a".repeat(14)}${"b".repeat(100)}`;
    expect(redactClip(text, 10)).toEqual({ text: "token=•••…", clipped: true });
  });
});

/**
 * The masking corpus: one fixed table of inputs and the exact text the
 * page or a model may see, covering every shape an earlier review round fixed (named
 * in each group) plus the prose that must stay. Every value is synthetic.
 * A change to `maskSecrets` keeps every row, or says here why one moved.
 */
const MASK_CORPUS: ReadonlyArray<readonly [input: string, output: string]> = [
  // p08 (first cut): headers, bearer tokens, query tickets, assignments,
  // flags, `name: value` and a URL's user and password.
  ["Authorization: Bearer abc.def-123", "Authorization: •••"],
  // fork: OpenAI session keys, labelled or not.
  ["key ek_68af2c1b9e0d4f here", "key ek_••• here"],
  ["Authorization: Basic dXNlcjpwdw==", "Authorization: •••"],
  ['curl -H "Authorization: Token tk-synthetic"', 'curl -H "Authorization: •••"'],
  ["use Bearer abcdef123456 here", "use Bearer ••• here"],
  ["ws://host/socket?ticket=t-123&x=1", "ws://host/socket?ticket=•••&x=1"],
  ["API_KEY=sk-live-123 pnpm deploy", "API_KEY=••• pnpm deploy"],
  ["ACCESS_KEY=ak-synthetic; next", "ACCESS_KEY=•••; next"],
  ["gh auth --token ghp_abc123", "gh auth --token •••"],
  ["run --client-secret=cs-synthetic now", "run --client-secret=••• now"],
  ["password: hunter2", "password: •••"],
  ["git clone https://me:pw@host/repo", "git clone https://•••@host/repo"],
  // p08 r1 Sol M1: a ticket in a tool title.
  ["Open ws://host/socket?ticket=t-synthetic-123", "Open ws://host/socket?ticket=•••"],
  // p08 r1 Sol M2: quoted JSON keys and single-quoted values.
  ['{"token":"tok-synthetic-1","x":1}', '{"token":"•••","x":1}'],
  ["export API_KEY='sk-synthetic-2'", "export API_KEY='•••'"],
  // m03 gate M2: quoted values through their quote; bare `key` in a query.
  ['mysql --password="synthetic multi word" -h db', 'mysql --password="•••" -h db'],
  ["PASSWORD='synthetic two words' run", "PASSWORD='•••' run"],
  ['a=1&b="x; y"&secret="s & t" end', 'a=1&b="x; y"&secret="•••" end'],
  ["https://api.example.invalid/?key=k-123&page=2", "https://api.example.invalid/?key=•••&page=2"],
  ["https://api.example.invalid/?page=2&key=k-123", "https://api.example.invalid/?page=2&key=•••"],
  // An unclosed quote runs to the end of its line, never past it.
  ['token="never closed\nnext line', 'token="•••\nnext line'],
  // m03 gate attempt 2 M2: a backslash-escaped quote doesn't end the value.
  [
    'mysql --password="synthetic \\"quoted suffix\\"" -h db.invalid',
    'mysql --password="•••" -h db.invalid',
  ],
  [JSON.stringify({ password: 'synthetic "quoted suffix"', x: 1 }), '{"password":"•••","x":1}'],
  // An escaped backslash before the quote does end it.
  ['--password="synthetic\\\\" next', '--password="•••" next'],
  // Prose that must stay as written.
  ["the token is rotated daily", "the token is rotated daily"],
  ["the key is rotated daily", "the key is rotated daily"],
  ["key: the main idea", "key: the main idea"],
  ["Bearer of bad news", "Bearer of bad news"],
  ["see https://host/repo for more", "see https://host/repo for more"],
  // The standalone owner's client tokens, bare or labelled.
  ["pasted sbo_app_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA here", "pasted sbo_app_••• here"],
  ["the key sbo_mcp_Zm9vYmFyLWJheg_qux-quux0123456789abcdefgh.", "the key sbo_mcp_•••."],
  ["sbo_app_ alone stays", "sbo_app_ alone stays"],
];

describe("maskSecrets", () => {
  it.each(MASK_CORPUS)("masks %j", (input: string, output: string) => {
    expect(maskSecrets(input)).toBe(output);
  });
});
