export type RadarErrorCode =
  | "AGENCY_PROFILE_REQUIRED"
  | "CANDIDATE_NOT_FOUND"
  | "OPPORTUNITY_NOT_FOUND"
  | "INVALID_INPUT"
  | "INVALID_URL"
  | "PRIVATE_NETWORK_BLOCKED"
  | "DNS_RESOLUTION_FAILED"
  | "TOO_MANY_REDIRECTS"
  | "RESPONSE_TOO_LARGE"
  | "PAGE_BLOCKED"
  | "ROBOTS_DISALLOWED"
  | "REQUEST_TIMEOUT"
  | "REQUEST_CANCELLED"
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_FAILED"
  | "EXPORT_PATH_BLOCKED"
  | "DATABASE_ERROR"
  | "INTERNAL_ERROR";

export class RadarError extends Error {
  readonly code: RadarErrorCode;
  readonly retryable: boolean;
  readonly partialResultId: string | undefined;
  readonly suggestions: string[];

  constructor(
    code: RadarErrorCode,
    message: string,
    options: {
      retryable?: boolean;
      cause?: unknown;
      partialResultId?: string;
      suggestions?: string[];
    } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "RadarError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.partialResultId = options.partialResultId;
    this.suggestions = options.suggestions ?? [];
  }

  toJSON(): {
    code: RadarErrorCode;
    message: string;
    retryable: boolean;
    partialResultId?: string;
    suggestions: string[];
  } {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.partialResultId
        ? { partialResultId: this.partialResultId }
        : {}),
      suggestions: this.suggestions,
    };
  }
}

export function toRadarError(error: unknown): RadarError {
  if (error instanceof RadarError) return error;
  return new RadarError("INTERNAL_ERROR", "The operation could not be completed.", {
    cause: error,
    suggestions: ["Retry with a smaller request", "Enable verbose diagnostics"],
  });
}
