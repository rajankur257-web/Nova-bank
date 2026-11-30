import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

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
}
