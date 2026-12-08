import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import type { AccessTokenPayload } from '../auth.types';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    private readonly configService: ConfigService,
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.configService.getOrThrow<string>('JWT_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (payload.tokenType !== 'access' || !payload.sub || !payload.sid) {
      throw new UnauthorizedException('Invalid access token claims');
    }

    let revokedInRedis: string | null = null;
    try {
      revokedInRedis = await this.redis.getClient().get(`revoked_session:${payload.sid}`);
    } catch {
      // Fall back to database session check if Redis is unavailable or rate-limited
    }
    if (revokedInRedis) {
      throw new UnauthorizedException('Session has been revoked');
    }

    const session = await this.prisma.sessionFamily.findUnique({
      where: { id: payload.sid },
      select: { revokedAt: true },
    });
    if (!session || session.revokedAt !== null) {
      throw new UnauthorizedException('Session is inactive or revoked');
    }

    (request as Request & { user: AccessTokenPayload }).user = payload;
    return true;
  }

  private extractBearerToken(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
