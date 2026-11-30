import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export enum OpenAccountTypeDto {
  savings = 'savings',
  current = 'current',
}

export class CreateAccountDto {
  @ApiProperty({ enum: OpenAccountTypeDto, example: OpenAccountTypeDto.savings })
  @IsEnum(OpenAccountTypeDto)
  type: OpenAccountTypeDto;
}

export class ListTransactionsQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ['debit', 'credit'] })
  @IsOptional()
  @IsIn(['debit', 'credit'])
  direction?: 'debit' | 'credit';

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  to?: string;
}
