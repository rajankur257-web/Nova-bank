import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

export class CreateScheduledPaymentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  fromAccountId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  toAccountId: string;

  @ApiProperty({ example: '25000' })
  @Transform(({ value }) => {
    if (typeof value === 'number') return String(value);
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'string') return value.trim();
    return value;
  })
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, { message: 'amountPaise must be a positive integer' })
  amountPaise: string;

  @ApiPropertyOptional({ example: 'INR', default: 'INR' })
  @IsOptional()
  @IsIn(['INR'])
  currency?: 'INR';

  @ApiProperty({ enum: ['once', 'daily', 'weekly', 'monthly'], example: 'monthly' })
  @IsIn(['once', 'daily', 'weekly', 'monthly'])
  frequency: 'once' | 'daily' | 'weekly' | 'monthly';

  @ApiPropertyOptional({ example: '2026-12-01T09:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  nextRunAt?: string;
}
