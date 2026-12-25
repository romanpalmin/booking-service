import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

// Валидация формы — только грубая (строка, ≤ 30 символов): канонизация и
// содержательная проверка номера — в normalizePhone (единый вид 7XXXXXXXXXX),
// ошибки нормализации отдаются как 400.
export class RequestCodeDto {
  @IsString()
  @MaxLength(30)
  phone!: string;
}

export class VerifyDto {
  @IsString()
  @MaxLength(30)
  phone!: string;

  @IsString()
  @MinLength(4)
  @MaxLength(8)
  code!: string;
}

// Имя/фамилия — те же ограничения, что в BookDto (1..60). Не только пробелы:
// «   » проходит MinLength(1) — содержательная проверка тут.
export class ProfileDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/, { message: 'firstName не может быть пустым' })
  @MinLength(1)
  @MaxLength(60)
  firstName!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/, { message: 'lastName не может быть пустым' })
  @MinLength(1)
  @MaxLength(60)
  lastName!: string;
}
