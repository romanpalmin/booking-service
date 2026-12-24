import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class BookDto {
  @IsUUID()
  slotId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  firstName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  lastName!: string;

  // грубая форма; канонизация — в normalizePhoneShared
  @IsString()
  @MaxLength(30)
  phone!: string;

  @IsString()
  @MinLength(4)
  @MaxLength(8)
  code!: string;
}
