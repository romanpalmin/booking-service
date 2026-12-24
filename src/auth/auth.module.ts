import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtGuard } from './jwt.guard';
import { FixedCodeSender } from './code-sender';
import { CODE_SENDER } from './code-sender.tokens';

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => ({ secret: process.env.JWT_SECRET, signOptions: { expiresIn: '7d' } }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtGuard, { provide: CODE_SENDER, useClass: FixedCodeSender }],
  exports: [AuthService, JwtModule, JwtGuard],
})
export class AuthModule {}
