import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Put, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CookieOptions, Request, Response } from 'express';
import { AdminGuard } from '../admin/admin.guard';
import { testLoginAllowed } from '../common/test-login';
import { Bp } from './bp.types';
import { BpGuard, CurrentBp } from './bp.guard';
import { BP_COOKIE, BP_SESSION_MS, BpsService, PHOTO_MAX_MB } from './bps.service';

/** A profile picture: small, so kept in memory until its type is checked. */
const photoUpload = FileInterceptor('photo', { storage: memoryStorage(), limits: { fileSize: PHOTO_MAX_MB * 1024 * 1024 + 1, files: 1 } });

const sendPhoto = (res: Response, f: { path: string; mime: string }) => {
  res.type(f.mime);
  res.set('Cache-Control', 'private, max-age=86400'); // the address changes with each new picture
  res.sendFile(f.path, (e) => e && !res.headersSent && res.sendStatus(404));
};

/** The admin looking at the BP pages has no profile to change. */
const own = (bp: Bp | undefined): Bp => {
  if (!bp) throw new ForbiddenException('Sign in as a brand promoter to change a profile.');
  return bp;
};

const cookieOptions = (req: Request): CookieOptions => ({
  httpOnly: true,
  sameSite: 'strict',
  // Hosts such as Render end https before the app and say so in this header
  secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
  path: '/api',
});

/** What the BP's own pages may know. */
const profile = (bp: Bp) => ({ id: bp.id, name: bp.name, phone: bp.phone, division: bp.division, district: bp.district, email: bp.email, birthDate: bp.birthDate, address: bp.address, education: bp.education, bio: bp.bio, photo: bp.photo });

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

  /** Profile details: email, birthDate (YYYY-MM-DD), address, education, bio. */
  @Put('me')
  @UseGuards(BpGuard)
  async update(@Body() body: Record<string, unknown>, @CurrentBp() bp: Bp | undefined) {
    return profile(await this.bps.updateProfile(own(bp).id, body ?? {}));
  }

  /** multipart/form-data: photo (JPEG, PNG or WebP) */
  @Post('me/photo')
  @HttpCode(200)
  @UseGuards(BpGuard)
  @UseInterceptors(photoUpload)
  async setPhoto(@UploadedFile() file: Express.Multer.File, @CurrentBp() bp: Bp | undefined) {
    return profile(await this.bps.setPhoto(own(bp).id, file));
  }

  @Delete('me/photo')
  @UseGuards(BpGuard)
  async removePhoto(@CurrentBp() bp: Bp | undefined) {
    return profile(await this.bps.removePhoto(own(bp).id));
  }

  @Get('me/photo')
  @UseGuards(BpGuard)
  async photo(@CurrentBp() bp: Bp | undefined, @Res() res: Response) {
    sendPhoto(res, await this.bps.photoFile(own(bp).id));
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

  @Get(':id/photo')
  async photo(@Param('id') id: string, @Res() res: Response) {
    sendPhoto(res, await this.bps.photoFile(id));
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
