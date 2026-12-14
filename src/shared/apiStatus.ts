export const ApiStatus = {
  NO_DATA: 100,
  SUCCESS: 101,
  ALREADY_EXISTS: 102,
  VALIDATION_ERROR: 103,
  UNAUTHORIZED: 104,
  FORBIDDEN: 105,
  INVALID_REQUEST: 106,
  NOT_FOUND: 107,
  SERVER_ERROR: 111,
} as const;

/*
 * This function is used to define the ApiStatusCode type.
*/
export type ApiStatusCode = (typeof ApiStatus)[keyof typeof ApiStatus];

export const ApiStatusHttp: Record<ApiStatusCode, number> = {
  [ApiStatus.NO_DATA]: 200,
  [ApiStatus.SUCCESS]: 200,
  [ApiStatus.ALREADY_EXISTS]: 409,
  [ApiStatus.VALIDATION_ERROR]: 422,
  [ApiStatus.UNAUTHORIZED]: 401,
  [ApiStatus.FORBIDDEN]: 403,
  [ApiStatus.INVALID_REQUEST]: 400,
  [ApiStatus.NOT_FOUND]: 404,
  [ApiStatus.SERVER_ERROR]: 500,
};

export const ApiStatusMessage: Record<ApiStatusCode, string> = {
  [ApiStatus.NO_DATA]: 'No data found',
  [ApiStatus.SUCCESS]: 'Success',
  [ApiStatus.ALREADY_EXISTS]: 'Already exists',
  [ApiStatus.VALIDATION_ERROR]: 'Validation error',
  [ApiStatus.UNAUTHORIZED]: 'Unauthorized',
  [ApiStatus.FORBIDDEN]: 'Forbidden',
  [ApiStatus.INVALID_REQUEST]: 'Invalid request',
  [ApiStatus.NOT_FOUND]: 'Not found',
  [ApiStatus.SERVER_ERROR]: 'Server error',
};
