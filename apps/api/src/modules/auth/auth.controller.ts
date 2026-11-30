import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RateLimit } from '../../common/guards/rate-limit.decorator';
import { AuthService, type RequestMeta } from './auth.service';
import type { AccessTokenPayload } from './auth.types';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import {
  LoginDto,
  LogoutDto,
  MfaVerifyDto,
  RefreshDto,
  RegisterDto,
  StepUpDto,
} from './dto/auth.dto';

function extractMeta(req: Request): RequestMeta {
  const deviceHeader = req.headers['x-device-fingerprint'];
  return {
    ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
    userAgent: String(req.headers['user-agent'] ?? 'unknown'),
    ...(typeof deviceHeader === 'string' && deviceHeader.length > 0
      ? { deviceFingerprint: deviceHeader }
      : {}),
  };
}

@ApiTags('Auth')
@Controller()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @RateLimit({ keyPrefix: 'auth_register', limit: 10, windowSeconds: 60 })
  @Post('auth/register')
  @ApiOperation({ summary: 'Register a new customer account' })
  @ApiResponse({ status: 201, description: 'User registered and session created' })
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.authService.register(dto, extractMeta(req));
  }

  @Public()
  @RateLimit({ keyPrefix: 'auth_login', limit: 10, windowSeconds: 60 })
  @HttpCode(HttpStatus.OK)
  @Post('auth/login')
  @ApiOperation({ summary: 'Authenticate with email, password, and optional MFA' })
  @ApiResponse({ status: 200, description: 'Authenticated session tokens returned' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, extractMeta(req));
  }

  @Public()
  @RateLimit({ keyPrefix: 'auth_refresh', limit: 20, windowSeconds: 60 })
  @HttpCode(HttpStatus.OK)
  @Post('auth/refresh')
  @ApiOperation({ summary: 'Rotate refresh token with reuse detection' })
  @ApiResponse({ status: 200, description: 'Rotated access and refresh tokens' })
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('auth/logout')
  @ApiOperation({ summary: 'Revoke the active session family' })
  logout(@CurrentUser() user: AccessTokenPayload, @Body() dto: LogoutDto) {
    return this.authService.logout(user, dto);
  }

  @ApiBearerAuth()
  @Post('auth/mfa/setup')
  @ApiOperation({ summary: 'Generate encrypted TOTP secret and single-use recovery codes' })
  setupMfa(@CurrentUser() user: AccessTokenPayload) {
    return this.authService.setupMfa(user);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('auth/mfa/verify')
  @ApiOperation({ summary: 'Verify TOTP code and enable MFA' })
  verifyMfa(@CurrentUser() user: AccessTokenPayload, @Body() dto: MfaVerifyDto) {
    return this.authService.verifyMfa(user, dto);
  }

  @ApiBearerAuth()
  @RateLimit({ keyPrefix: 'auth_step_up', limit: 10, windowSeconds: 60 })
  @HttpCode(HttpStatus.OK)
  @Post('auth/step-up')
  @ApiOperation({ summary: 'Issue short-lived step-up token for sensitive actions' })
  stepUp(@CurrentUser() user: AccessTokenPayload, @Body() dto: StepUpDto) {
    return this.authService.stepUp(user, dto);
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Return authenticated user profile' })
  me(@CurrentUser() user: AccessTokenPayload) {
    return this.authService.getProfile(user.sub);
  }
}
