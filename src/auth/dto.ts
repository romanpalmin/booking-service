import { IsString, MaxLength, MinLength } from 'class-validator';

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
