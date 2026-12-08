import { CanActivate, ExecutionContext, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES } from '@novabank/shared';
import type { Request, Response } from 'express';
import { RedisService } from '../../modules/redis/redis.service';
import { DomainException } from '../exceptions/domain.exception';
import { RATE_LIMIT_KEY, type RateLimitOptions } from './rate-limit.decorator';

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!options) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const ip = request.ip || request.socket.remoteAddress || 'unknown';
    const email =
      typeof request.body === 'object' &&
      request.body !== null &&
      typeof (request.body as { email?: unknown }).email === 'string'
        ? (request.body as { email: string }).email.toLowerCase()
        : '';

    const key = email ? `rl:${options.keyPrefix}:${ip}:${email}` : `rl:${options.keyPrefix}:${ip}`;
    let result: { allowed: boolean; remaining: number; resetAfterSeconds: number };
    try {
      result = await this.redis.consumeRateLimit(key, options.limit, options.windowSeconds);
    } catch (error) {
      this.logger.warn(
        `Rate-limit Redis check skipped due to error: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return true;
    }

    response.setHeader('X-RateLimit-Limit', String(options.limit));
    response.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      response.setHeader('Retry-After', String(result.resetAfterSeconds));
      throw new DomainException(
        ERROR_CODES.LIMIT_EXCEEDED,
        'Too many requests. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
        { retryAfterSeconds: result.resetAfterSeconds },
      );
    }

    return true;
  }
}
