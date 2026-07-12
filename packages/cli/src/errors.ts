// Exit codes (PRD-04 section 2): 0 ok, 2 low confidence / not found,
// 3 vault error, 4 config error, 5 external tool error.
export class CliError extends Error {
  constructor(public exitCode: 2 | 3 | 4 | 5, message: string) { super(message); }
}
