/** A problem the operator can fix. The message is shown in Studio. */
export class InputError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}
