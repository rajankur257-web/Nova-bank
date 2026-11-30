import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ERROR_CODES, type ApiErrorResponse, type ErrorCode } from '@novabank/shared';
import type { Request, Response } from 'express';
import { MetricsService } from '../../modules/observability/metrics.service';
import { captureUnhandledError } from '../../modules/observability/otel';
import { DomainException } from '../exceptions/domain.exception';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  constructor(@Optional() private readonly metrics?: MetricsService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId =
      (request.headers['x-request-id'] as string | undefined) ??
      (request as Request & { id?: string }).id;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ApiErrorResponse;

    if (exception instanceof DomainException) {
      status = exception.getStatus();
      body = {
        code: exception.domainCode,
        message: exception.message,
        ...(requestId ? { requestId } : {}),
        ...(exception.details ? { details: exception.details } : {}),
      };
    } else if (exception instanceof BadRequestException) {
      status = HttpStatus.BAD_REQUEST;
      const res = exception.getResponse();
      const message =
        typeof res === 'object' && res !== null && 'message' in res
          ? Array.isArray((res as { message: unknown }).message)
            ? (res as { message: string[] }).message.join('; ')
            : String((res as { message: unknown }).message)
          : exception.message;
      body = {
        code: ERROR_CODES.VALIDATION_FAILED,
        message,
        ...(requestId ? { requestId } : {}),
      };
    } else if (
      exception instanceof UnauthorizedException ||
      exception instanceof ForbiddenException
    ) {
      status = exception.getStatus();
      body = {
        code: ERROR_CODES.FORBIDDEN,
        message: exception.message || 'Access denied',
        ...(requestId ? { requestId } : {}),
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      const maybeCode =
        typeof res === 'object' && res !== null && 'code' in res
          ? ((res as { code?: ErrorCode }).code ?? ERROR_CODES.VALIDATION_FAILED)
          : status === HttpStatus.TOO_MANY_REQUESTS
            ? ERROR_CODES.LIMIT_EXCEEDED
            : ERROR_CODES.VALIDATION_FAILED;
      body = {
        code: maybeCode,
        message: exception.message,
        ...(requestId ? { requestId } : {}),
      };
    } else {
      const errMessage = exception instanceof Error ? exception.message : 'Unknown error';
      this.logger.error(`Unhandled error [${requestId ?? 'no-req-id'}]: ${errMessage}`);
      this.metrics?.recordHttp5xx();
      captureUnhandledError(exception, requestId);
      body = {
        code: ERROR_CODES.FORBIDDEN,
        message: 'An unexpected error occurred',
        ...(requestId ? { requestId } : {}),
      };
    }

    response.status(status).json(body);
  }
}
