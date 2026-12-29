export class InputError extends Error {
  status: number;
  constructor(field: string, message: string, status = 400) { super(field + ': ' + message); this.status = status; }
}
