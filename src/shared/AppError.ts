import { ApiStatus, type ApiStatusCode } from './apiStatus';

export class AppError extends Error {
  readonly status: ApiStatusCode;
  readonly data: unknown;

  constructor(status: ApiStatusCode, message: string, data: unknown = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.data = data;
  }

  static noData(message = 'No data found', data: unknown = null) {
    return new AppError(ApiStatus.NO_DATA, message, data);
  }

  static validation(message: string, data: unknown = null) {
    return new AppError(ApiStatus.VALIDATION_ERROR, message, data);
  }

  static unauthorized(message = 'Unauthorized') {
    return new AppError(ApiStatus.UNAUTHORIZED, message);
  }

  static forbidden(message = 'Forbidden') {
    return new AppError(ApiStatus.FORBIDDEN, message);
  }

  static invalid(message: string, data: unknown = null) {
    return new AppError(ApiStatus.INVALID_REQUEST, message, data);
  }

  static notFound(message = 'Not found') {
    return new AppError(ApiStatus.NOT_FOUND, message);
  }

  static exists(message = 'Already exists') {
    return new AppError(ApiStatus.ALREADY_EXISTS, message);
  }

  static server(message = 'Server error') {
    return new AppError(ApiStatus.SERVER_ERROR, message);
  }
}
