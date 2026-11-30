import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateTransferDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  fromAccountId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  toAccountId: string;

  @ApiProperty({ example: '50000', description: 'Positive integer minor units (paise)' })
  @Transform(({ value }) => {
    if (typeof value === 'number') {
      return Number.isInteger(value) ? String(value) : String(value);
    }
    if (typeof value === 'bigint') {
      return value.toString();
    }
    if (typeof value === 'string') {
      return value.trim();
    }
    return value;
  })
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, {
    message: 'amountPaise must be a positive integer count of minor units (no decimals)',
  })
  amountPaise: string;

  @ApiPropertyOptional({ example: 'INR', default: 'INR' })
  @IsOptional()
  @IsIn(['INR'])
  currency?: 'INR';

  @ApiPropertyOptional({ example: 'Rent payment' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  description?: string;
}

export class ReverseTransferDto {
  @ApiProperty({ example: 'Customer dispute resolution reversal' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason: string;
}
