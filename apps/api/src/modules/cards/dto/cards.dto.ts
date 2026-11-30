import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';

function normalizePositivePaise({ value }: { value: unknown }) {
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  return value;
}

export class CreateCardDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  accountId: string;

  @ApiPropertyOptional({ example: '500000' })
  @IsOptional()
  @Transform(normalizePositivePaise)
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, { message: 'dailyLimitPaise must be a positive integer' })
  dailyLimitPaise?: string;

  @ApiPropertyOptional({ example: '100000' })
  @IsOptional()
  @Transform(normalizePositivePaise)
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, { message: 'perTxLimitPaise must be a positive integer' })
  perTxLimitPaise?: string;
}

export class UpdateCardLimitsDto {
  @ApiProperty({ example: '500000' })
  @Transform(normalizePositivePaise)
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, { message: 'dailyLimitPaise must be a positive integer' })
  dailyLimitPaise: string;

  @ApiProperty({ example: '100000' })
  @Transform(normalizePositivePaise)
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, { message: 'perTxLimitPaise must be a positive integer' })
  perTxLimitPaise: string;
}

export class AuthorizeCardChargeDto {
  @ApiProperty({ example: '25000' })
  @Transform(normalizePositivePaise)
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, { message: 'amountPaise must be a positive integer' })
  amountPaise: string;

  @ApiPropertyOptional({ example: 'Simulated Merchant POS' })
  @IsOptional()
  @IsString()
  merchant?: string;
}
