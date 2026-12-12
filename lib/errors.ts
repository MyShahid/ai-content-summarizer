/**
 * An error whose message is safe to show to the user.
 * Anything that is not an AppError is reported as a generic 500.
 */
export class AppError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
  }
}
