// A problem the person at the dashboard can act on. Its message is shown to them.
export class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
