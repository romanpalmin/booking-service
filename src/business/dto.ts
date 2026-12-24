import {
  IsArray,
  ArrayMaxSize,
  ArrayMinSize,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class RegisterBusinessDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class DayScheduleDto {
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @IsInt()
  @Min(0)
  @Max(1439)
  startMinutes!: number;

  // endMinutes = 1440 разрешён: окно 23:00–24:00 (рабочий день до полуночи).
  @IsInt()
  @Min(1)
  @Max(1440)
  endMinutes!: number;

  @IsIn(['INDIVIDUAL', 'GROUP'])
  format!: 'INDIVIDUAL' | 'GROUP';

  @IsInt()
  @Min(1)
  @Max(100)
  capacity!: number;
}

export class SetScheduleDto {
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => DayScheduleDto)
  days!: DayScheduleDto[];
}
