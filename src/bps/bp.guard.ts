import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { ADMIN_COOKIE, AdminAuthService } from '../admin/admin-auth.service';
import { readCookie } from '../admin/admin.guard';
import { Bp } from './bp.types';
import { BP_COOKIE, BpsService } from './bps.service';

type BpRequest = Request & { bp?: Bp };

/** Brand promoter pages need a signed-in, approved BP. An admin gets in too, to preview them. */
@Injectable()
export class BpGuard implements CanActivate {
  constructor(
    private readonly bps: BpsService,
    private readonly admin: AdminAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<BpRequest>();
    req.bp = await this.bps.fromToken(readCookie(req, BP_COOKIE));
    if (req.bp || this.admin.verifyToken(readCookie(req, ADMIN_COOKIE))) return true;
    throw new UnauthorizedException('Sign in first.');
  }
}

/** The signed-in brand promoter; undefined when an admin is previewing. Use behind BpGuard. */
export const CurrentBp = createParamDecorator((_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<BpRequest>().bp);

/**
 * May this BP open something that belongs to `ownerId`? Admins may, and things from
 * before there were accounts have no owner.
 */
export const mayOpen = (bp: Bp | undefined, ownerId: string | undefined) => !bp || !ownerId || bp.id === ownerId;
