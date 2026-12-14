/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the api response for the shared.
 */
import type { Response } from 'express';
import {
  ApiStatus,
  ApiStatusHttp,
  ApiStatusMessage,
  type ApiStatusCode,
} from './apiStatus';

/*
 * This function is used to define the ApiEnvelope type.
*/
export type ApiEnvelope<T = unknown> = {
  status: ApiStatusCode;
  message: string;
  data: T;
};

export const sendApiResponse = <T>(
  response: Response,
  status: ApiStatusCode,
  message?: string,
  data: T | null = null,
  httpStatusOverride?: number
) => {
  const httpStatus = httpStatusOverride ?? ApiStatusHttp[status];
  const payload: ApiEnvelope<T | null> = {
    status,
    message: message ?? ApiStatusMessage[status],
    data,
  };
  return response.status(httpStatus).json(payload);
};

export const sendSuccess = <T>(
  response: Response,
  data: T,
  message = ApiStatusMessage[ApiStatus.SUCCESS],
  httpStatus = 200
) => sendApiResponse(response, ApiStatus.SUCCESS, message, data, httpStatus);

export const sendNoData = <T>(
  response: Response,
  data: T,
  message = ApiStatusMessage[ApiStatus.NO_DATA]
) => sendApiResponse(response, ApiStatus.NO_DATA, message, data);
