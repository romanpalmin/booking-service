import { Body, Controller, Get, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { ProfileDto, RequestCodeDto, VerifyDto } from './dto';
import { JwtGuard, getActor } from './jwt.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('request-code')
  requestCode(@Body() dto: RequestCodeDto) {
    return this.auth.requestCode(dto.phone);
  }

  @Post('verify')
  verify(@Body() dto: VerifyDto) {
    return this.auth.verify(dto.phone, dto.code);
  }

  // Кто я: телефон, имя и есть ли бизнес (роль выводится из данных).
  @UseGuards(JwtGuard)
  @Get('me')
  async me(@Req() req: Request) {
    const actor = getActor(req);
    return this.auth.me(actor.userId);
  }

  // Имя/фамилия (ТЗ п.1: админ указывает их при регистрации). Вход по телефону
  // не собирает имя — профиль дозаполняется отдельным запросом после входа.
  @UseGuards(JwtGuard)
  @Put('profile')
  async updateProfile(@Req() req: Request, @Body() dto: ProfileDto) {
    const actor = getActor(req);
    return this.auth.updateProfile(actor.userId, dto);
  }
}
