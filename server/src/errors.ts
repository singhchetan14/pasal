export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) =>
  new AppError(400, 'bad_request', msg, details);
export const unauthorized = (msg = 'Please log in again') => new AppError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Your role cannot do this') => new AppError(403, 'forbidden', msg);
export const notFound = (what = 'It') => new AppError(404, 'not_found', `${what} was not found`);
export const conflict = (msg: string, details?: unknown) =>
  new AppError(409, 'conflict', msg, details);
