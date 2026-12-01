/** Every error this package throws. */
export class SocialMCPError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = new.target.name
  }
}

/** The API answered with an error. Branch on `code`: it is stable (e.g. `too_long`, `account_not_connected`). */
export class APIError extends SocialMCPError {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown> | undefined
  readonly headers: Headers

  constructor(status: number, code: string, message: string, details: Record<string, unknown> | undefined, headers: Headers) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.headers = headers
  }

  /** @internal */
  static from(status: number, body: string, headers: Headers): APIError {
    let code = 'unknown'
    let message = body || `HTTP ${status}`
    let details: Record<string, unknown> | undefined
    try {
      const e = (JSON.parse(body) as { error?: { code?: unknown; message?: unknown; details?: unknown } }).error
      if (e && typeof e.code === 'string') {
        code = e.code
        if (typeof e.message === 'string') message = e.message
        if (e.details && typeof e.details === 'object') details = e.details as Record<string, unknown>
      }
    } catch {
      // Not JSON: keep the body as the message.
    }
    const Cls = classFor(status)
    return new Cls(status, code, message, details, headers)
  }
}

export class BadRequestError extends APIError {}
export class AuthenticationError extends APIError {}
export class PermissionDeniedError extends APIError {}
export class NotFoundError extends APIError {}
export class ConflictError extends APIError {}
export class GoneError extends APIError {}
export class PayloadTooLargeError extends APIError {}
export class UnsupportedMediaTypeError extends APIError {}
export class UnprocessableEntityError extends APIError {}
/** A posting limit: the daily limit, or another post on that account too close in time. Not retried: it won't clear in seconds. */
export class RateLimitError extends APIError {}
export class InternalServerError extends APIError {}

function classFor(status: number): typeof APIError {
  switch (status) {
    case 400: return BadRequestError
    case 401: return AuthenticationError
    case 403: return PermissionDeniedError
    case 404: return NotFoundError
    case 409: return ConflictError
    case 410: return GoneError
    case 413: return PayloadTooLargeError
    case 415: return UnsupportedMediaTypeError
    case 422: return UnprocessableEntityError
    case 429: return RateLimitError
  }
  return status >= 500 ? InternalServerError : APIError
}

/** The request never got an answer (network down, DNS, connection reset…). */
export class APIConnectionError extends SocialMCPError {
  constructor(message: string, cause?: unknown) {
    super(message, { cause })
  }
}

/** The request took longer than `timeout`. */
export class APITimeoutError extends APIConnectionError {}
