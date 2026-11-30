import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [AuthService, EncryptionService, JwtAuthGuard],
  exports: [AuthService, EncryptionService, JwtAuthGuard, JwtModule],
})
export class AuthModule {}
