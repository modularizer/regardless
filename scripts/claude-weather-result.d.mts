export function claudeWeatherPrompt(config: { schema: object; instructions: string }): string;
export function claudeWeatherFailure(stdout: string): string;
export function decodeClaudeWeatherResult(stdout: string): Record<string, unknown>;
