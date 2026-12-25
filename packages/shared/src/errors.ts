export type StudioErrorCode =
  | "REVISION_CONFLICT"
  | "RUN_IN_PROGRESS"
  | "SHOT_MERGE_CONFLICT"
  | "APPROVAL_REQUIRED"
  | "VALIDATION_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "NOT_FOUND"
  | "PROVIDER_ERROR"
  | "MEDIA_TOOL_ERROR"
  | "FORBIDDEN_PATH"
  | "UNAUTHORIZED"
  | "INTERNAL_ERROR";

export class StudioError extends Error {
  public readonly code: StudioErrorCode;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: StudioErrorCode,
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "StudioError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}
