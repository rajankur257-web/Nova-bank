import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

export const SPENDING_CATEGORIES = [
  'housing',
  'food',
  'utilities',
  'transport',
  'shopping',
  'transfers',
  'other',
] as const;

export type SpendingCategory = (typeof SPENDING_CATEGORIES)[number];

export class SpendingQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class InsightsTransactionsQueryDto extends SpendingQueryDto {
  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ForecastQueryDto {
  @ApiPropertyOptional({ default: 30, minimum: 7, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(90)
  days?: number;
}

export class OverrideCategoryDto {
  @ApiProperty({ enum: SPENDING_CATEGORIES })
  @IsIn(SPENDING_CATEGORIES)
  category: SpendingCategory;
}

export class UpsertBudgetDto {
  @ApiProperty({ enum: SPENDING_CATEGORIES })
  @IsIn(SPENDING_CATEGORIES)
  category: SpendingCategory;

  @ApiProperty({ example: '1500000' })
  @Transform(({ value }) => {
    if (typeof value === 'number') return String(value);
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'string') return value.trim();
    return value;
  })
  @IsString()
  @Matches(/^[1-9]\d{0,17}$/, { message: 'monthlyLimitPaise must be a positive integer' })
  monthlyLimitPaise: string;

  @ApiPropertyOptional({ default: 80, minimum: 10, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(100)
  alertThresholdPct?: number;
}
