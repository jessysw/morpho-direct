export class ToolError extends Error {
  constructor(
    readonly code: 'REFUSED' | 'SIMULATION_FAILED' | 'CONFIG' | 'CHAIN' | 'STATE',
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}
export function safeError(error: unknown): {
  code: string;
  message: string;
  details?: Record<string, unknown>;
} {
  // Provider errors can contain request URLs, headers, OTPs and response bodies.
  if (error instanceof ToolError)
    return {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    };
  return {
    code: 'INTERNAL',
    message:
      'Operation failed. No provider response or credential was included in this diagnostic.',
  };
}
export function refuse(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ToolError('REFUSED', message);
}
