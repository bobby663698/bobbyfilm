/**
 * What is said of a failure: its message, or nothing when there is none to say.
 * @param {unknown} error
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string' && error) return error;
  return '';
}
