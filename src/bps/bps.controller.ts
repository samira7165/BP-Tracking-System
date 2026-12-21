import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { CookieOptions, Request, Response } from 'express';
import { AdminGuard } from '../admin/admin.guard';
import { testLoginAllowed } from '../common/test-login';
import { Bp } from './bp.types';
import { BpGuard, CurrentBp } from './bp.guard';
import { BP_COOKIE, BP_SESSION_MS, BpsService } from './bps.service';

const cookieOptions = (req: Request): CookieOptions => ({
  httpOnly: true,
  sameSite: 'strict',
  // Hosts such as Render end https before the app and say so in this header
  secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
  path: '/api',
});

/** What the BP's own pages may know. */
const profile = (bp: Bp) => ({ id: bp.id, name: bp.name, phone: bp.phone, division: bp.division, district: bp.district });

@Controller('bp')
export class BpController {
  constructor(private readonly bps: BpsService) {}

  @Post('signup')
  signUp(@Body() body: Record<string, unknown>) {
    return this.bps.signUp(body ?? {});
  }

  @Post('login')
  @HttpCode(200)
  async signIn(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { bp, token } = !body?.password && testLoginAllowed(req) ? await this.bps.signInTest() : await this.bps.signIn(body ?? {});
    res.cookie(BP_COOKIE, token, { ...cookieOptions(req), maxAge: BP_SESSION_MS });
    return profile(bp);
  }

  /** For the sign-in page: whether a user name can be typed instead of a mobile number. */
  @Get('sign-in-options')
  options() {
    return { userName: !!this.bps.testUser() };
  }

  @Post('logout')
  @HttpCode(204)
  signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(BP_COOKIE, cookieOptions(req));
  }

  @Get('me')
  @UseGuards(BpGuard)
  me(@CurrentBp() bp: Bp | undefined) {
    return bp ? profile(bp) : { name: 'Admin preview', division: 'Dhaka', district: 'Dhaka', preview: true };
  }
}

@Controller('admin/bps')
@UseGuards(AdminGuard)
export class AdminBpsController {
  constructor(private readonly bps: BpsService) {}

  @Get()
  list() {
    return this.bps.list();
  }

  @Put(':id/status')
  setStatus(@Param('id') id: string, @Body() body: { status?: unknown }) {
    return this.bps.setStatus(id, body?.status);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  resetPassword(@Param('id') id: string) {
    return this.bps.resetPassword(id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.bps.remove(id);
  }
}
