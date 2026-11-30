import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@novabank/shared';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import { AuditService } from '../audit/audit.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import type { RejectKycDto, SubmitKycDto } from './dto/kyc.dto';

@Injectable()
export class KycService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  async submit(userId: string, role: string, dto: SubmitKycDto) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, kycStatus: true },
    });

    if (user.kycStatus === 'approved') {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'KYC is already approved',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (user.kycStatus === 'pending') {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'KYC submission is already pending review',
        HttpStatus.CONFLICT,
      );
    }

    const ciphertext = this.encryption.encrypt(dto.documentNumber.trim().toUpperCase());
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.user.update({
        where: { id: userId },
        data: {
          kycStatus: 'pending',
          kycDocType: dto.documentType,
          kycDocNumberCiphertext: ciphertext,
          kycSubmittedAt: now,
          kycReviewedById: null,
          kycReviewedAt: null,
          kycRejectionReason: null,
          ...(dto.fullName ? { fullName: dto.fullName.trim() } : {}),
        },
        select: {
          id: true,
          kycStatus: true,
          kycDocType: true,
          kycSubmittedAt: true,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'kyc.submitted',
          entityType: 'user',
          entityId: userId,
          payload: { documentType: dto.documentType },
        },
        tx,
      );

      return saved;
    });

    return {
      kycStatus: updated.kycStatus,
      documentType: updated.kycDocType,
      maskedDocumentNumber: this.maskNumber(dto.documentNumber.trim().toUpperCase()),
      submittedAt: updated.kycSubmittedAt?.toISOString() ?? null,
    };
  }

  async getStatus(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        kycStatus: true,
        kycDocType: true,
        kycDocNumberCiphertext: true,
        kycSubmittedAt: true,
        kycReviewedAt: true,
        kycRejectionReason: true,
      },
    });

    return {
      kycStatus: user.kycStatus,
      documentType: user.kycDocType,
      maskedDocumentNumber: user.kycDocNumberCiphertext
        ? this.maskCiphertext(user.kycDocNumberCiphertext)
        : null,
      submittedAt: user.kycSubmittedAt?.toISOString() ?? null,
      reviewedAt: user.kycReviewedAt?.toISOString() ?? null,
      rejectionReason: user.kycRejectionReason,
    };
  }

  async listPending() {
    const pendingUsers = await this.prisma.user.findMany({
      where: { kycStatus: 'pending' },
      orderBy: { kycSubmittedAt: 'asc' },
      select: {
        id: true,
        email: true,
        fullName: true,
        kycStatus: true,
        kycDocType: true,
        kycDocNumberCiphertext: true,
        kycSubmittedAt: true,
      },
    });

    return {
      items: pendingUsers.map((u) => ({
        userId: u.id,
        email: u.email,
        fullName: u.fullName,
        kycStatus: u.kycStatus,
        documentType: u.kycDocType,
        maskedDocumentNumber: u.kycDocNumberCiphertext
          ? this.maskCiphertext(u.kycDocNumberCiphertext)
          : null,
        submittedAt: u.kycSubmittedAt?.toISOString() ?? null,
      })),
    };
  }

  async approve(admin: AccessTokenPayload, targetUserId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, kycStatus: true },
    });

    if (!target) {
      throw new DomainException(ERROR_CODES.FORBIDDEN, 'User not found', HttpStatus.NOT_FOUND);
    }

    if (target.kycStatus !== 'pending') {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Only pending KYC submissions can be approved',
        HttpStatus.BAD_REQUEST,
      );
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.user.update({
        where: { id: targetUserId },
        data: {
          kycStatus: 'approved',
          kycReviewedById: admin.sub,
          kycReviewedAt: now,
          kycRejectionReason: null,
        },
        select: {
          id: true,
          kycStatus: true,
          kycReviewedAt: true,
        },
      });

      await this.audit.record(
        {
          actorUserId: admin.sub,
          actorRole: admin.role,
          action: 'kyc.approved',
          entityType: 'user',
          entityId: targetUserId,
        },
        tx,
      );

      return saved;
    });

    return {
      userId: updated.id,
      kycStatus: updated.kycStatus,
      reviewedAt: updated.kycReviewedAt?.toISOString() ?? null,
    };
  }

  async reject(admin: AccessTokenPayload, targetUserId: string, dto: RejectKycDto) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, kycStatus: true },
    });

    if (!target) {
      throw new DomainException(ERROR_CODES.FORBIDDEN, 'User not found', HttpStatus.NOT_FOUND);
    }

    if (target.kycStatus !== 'pending') {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Only pending KYC submissions can be rejected',
        HttpStatus.BAD_REQUEST,
      );
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.user.update({
        where: { id: targetUserId },
        data: {
          kycStatus: 'rejected',
          kycReviewedById: admin.sub,
          kycReviewedAt: now,
          kycRejectionReason: dto.reason.trim(),
        },
        select: {
          id: true,
          kycStatus: true,
          kycReviewedAt: true,
          kycRejectionReason: true,
        },
      });

      await this.audit.record(
        {
          actorUserId: admin.sub,
          actorRole: admin.role,
          action: 'kyc.rejected',
          entityType: 'user',
          entityId: targetUserId,
          payload: { reason: dto.reason.trim() },
        },
        tx,
      );

      return saved;
    });

    return {
      userId: updated.id,
      kycStatus: updated.kycStatus,
      reviewedAt: updated.kycReviewedAt?.toISOString() ?? null,
      rejectionReason: updated.kycRejectionReason,
    };
  }

  private maskCiphertext(ciphertext: string): string {
    const plaintext = this.encryption.decrypt(ciphertext);
    return this.maskNumber(plaintext);
  }

  private maskNumber(value: string): string {
    const visible = value.slice(-4);
    return `${'*'.repeat(Math.max(value.length - 4, 4))}${visible}`;
  }
}
