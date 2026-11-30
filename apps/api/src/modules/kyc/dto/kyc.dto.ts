import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export enum KycDocumentType {
  pan = 'pan',
  aadhaar = 'aadhaar',
  passport = 'passport',
}

export class SubmitKycDto {
  @ApiProperty({ enum: KycDocumentType, example: KycDocumentType.pan })
  @IsEnum(KycDocumentType)
  documentType: KycDocumentType;

  @ApiProperty({ example: 'TESTPAN1234A', description: 'Simulated document number only' })
  @IsString()
  @Matches(/^[A-Za-z0-9]{6,20}$/, {
    message: 'documentNumber must be 6-20 alphanumeric characters',
  })
  documentNumber: string;

  @ApiPropertyOptional({ example: 'Aarav Sharma' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName?: string;
}

export class RejectKycDto {
  @ApiProperty({ example: 'Document image blurry or unreadable in simulation' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason: string;
}
