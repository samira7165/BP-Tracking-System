import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { mayOpen } from '../bps/bp.guard';
import { TestsStore } from './tests.store';

/** A brand promoter can only open and answer their own attempts. Runs after BpGuard, before an upload is saved. */
@Injectable()
export class OwnSubmissionGuard implements CanActivate {
  constructor(private readonly store: TestsStore) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const owner = await this.store.ownerOf(String(req.params.id));
    if (owner === undefined || !mayOpen(req.bp, owner ?? undefined)) throw new NotFoundException('This exam attempt does not exist (any more).');
    return true;
  }
}
