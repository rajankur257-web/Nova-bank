import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreatePayeeDto {
  @ApiProperty({ example: 'Diya Patel' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  @ApiProperty({ example: '400010000027' })
  @IsString()
  @Matches(/^\d{10,16}$/, { message: 'accountNumber must be 10 to 16 digits' })
  accountNumber: string;

  @ApiPropertyOptional({ example: 'NOVA0000001' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'Invalid IFSC code format' })
  ifscCode?: string;
}
