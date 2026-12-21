// 统一 API 响应格式：成功 { data }；失败 { error: { code, message } }。
// 未捕获异常只回 500 internal_error，堆栈与内部路径仅写服务端日志，绝不进响应体。
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers?: HeadersInit;

  constructor(status: number, code: string, message: string, headers?: HeadersInit) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export interface ErrorBody {
  code: string;
  message: string;
}

export function ok<T>(data: T, init?: { status?: number; headers?: HeadersInit }): Response {
  return Response.json({ data }, { status: init?.status ?? 200, headers: init?.headers });
}

export function fail(error: ErrorBody, init?: { status?: number; headers?: HeadersInit }): Response {
  return Response.json({ error }, { status: init?.status ?? 400, headers: init?.headers });
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return fail({ code: error.code, message: error.message }, { status: error.status, headers: error.headers });
  }
  console.error("[api] 未捕获异常：", error);
  return fail({ code: "internal_error", message: "服务器内部错误，请稍后再试" }, { status: 500 });
}

/** 包装 Route Handler：把抛出的 ApiError 与未知异常统一转成响应 */
export function apiHandler<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}
