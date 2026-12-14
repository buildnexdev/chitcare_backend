/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the error handler for the middlewares.
 */
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../shared/AppError';
import { ApiStatus } from '../shared/apiStatus';
import { sendApiResponse } from '../shared/apiResponse';

export const asyncHandler =
  (handler: (request: Request, response: Response, next: NextFunction) => Promise<unknown>) =>
  (request: Request, response: Response, next: NextFunction) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };

/*
 * This function is used to define the notFoundHandler type.
*/
export const notFoundHandler = (_request: Request, _response: Response, next: NextFunction) => {
  next(AppError.notFound('API endpoint not found.'));
};

/*
 * This function is used to define the errorHandler type.
*/
export const errorHandler = (
  error: unknown,
  _request: Request,
  response: Response,
  next: NextFunction
) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    sendApiResponse(response, error.status, error.message, error.data);
    return;
  }

  const mysqlCode = (error as { code?: string })?.code;
  if (mysqlCode === 'ER_DUP_ENTRY') {
    sendApiResponse(response, ApiStatus.ALREADY_EXISTS, 'Already exists');
    return;
  }

  console.error('Unhandled API error:', error);
  const mysqlMessage = String((error as { sqlMessage?: string })?.sqlMessage ?? '').trim();
  const rawMessage = error instanceof Error ? error.message : '';
  if (/ECONNRESET|connection is in closed state|Connection lost/i.test(rawMessage)) {
    sendApiResponse(
      response,
      ApiStatus.SERVER_ERROR,
      'Database connection was interrupted while saving. Please try again.'
    );
    return;
  }
  const fallbackMessage = mysqlMessage || rawMessage || 'Server error';
  sendApiResponse(response, ApiStatus.SERVER_ERROR, fallbackMessage);
};
