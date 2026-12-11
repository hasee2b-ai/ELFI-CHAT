import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { Request, Response } from "express";

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host
      .switchToHttp()
      .getRequest<Request & { requestId?: string }>();
    const status = getStatus(exception);
    const code =
      status === 503
        ? "SERVICE_UNAVAILABLE"
        : status === 404
          ? "NOT_FOUND"
          : status >= 500
            ? "INTERNAL_ERROR"
            : "REQUEST_ERROR";
    response.status(status).json({
      error: {
        code,
        message: status >= 500 ? "Service unavailable" : "Request failed",
        requestId: request.requestId ?? "unknown",
      },
    });
  }
}

function getStatus(exception: unknown): number {
  if (exception instanceof HttpException) return exception.getStatus();
  if (
    exception &&
    typeof exception === "object" &&
    "status" in exception &&
    typeof exception.status === "number"
  ) {
    const status = exception.status;
    if (Number.isInteger(status) && status >= 400 && status < 500)
      return status;
  }
  return HttpStatus.INTERNAL_SERVER_ERROR;
}
