export class FimError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = "FimError";
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

export function failReasonFromStatus(status: number): "auth" | "quota" | "rate_limit" | "http" {
  if (status === 401 || status === 403) {
    return "auth";
  }
  if (status === 402) {
    return "quota";
  }
  if (status === 429) {
    return "rate_limit";
  }
  return "http";
}
