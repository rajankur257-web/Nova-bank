import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@novabank/shared';

export class DomainException extends HttpException {
  constructor(
    public readonly domainCode: ErrorCode,
    message: string,
    status: HttpStatus,
    public readonly details?: Record<string, unknown>,
  ) {
    super({ code: domainCode, message, details }, status);
  }
}
