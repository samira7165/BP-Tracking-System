import { Global, Injectable, Module } from '@nestjs/common';
import { ProcessingQueue } from '../recordings/processing-queue';

type Handler = (id: string) => Promise<boolean>;

/**
 * One line for every job that calls the AI (script recordings and course exams),
 * so Gemini is only ever asked about one thing at a time, in the order they arrived.
 */
@Injectable()
export class JobQueue {
  private readonly handlers = new Map<string, Handler>();
  private readonly queue = new ProcessingQueue((key) => {
    const [kind, id] = split(key);
    const run = this.handlers.get(kind);
    return run ? run(id) : Promise.resolve(false);
  });

  register(kind: string, run: Handler) {
    this.handlers.set(kind, run);
  }

  add(kind: string, id: string) {
    this.queue.add(`${kind}:${id}`);
  }

  has(kind: string, id: string) {
    return this.queue.has(`${kind}:${id}`);
  }

  remove(kind: string, id: string) {
    this.queue.remove(`${kind}:${id}`);
  }

  /** Place in the whole line, counting both kinds. */
  position(kind: string, id: string) {
    return this.queue.position(`${kind}:${id}`);
  }

  /** The ids of this kind that are waiting or running. */
  ids(kind: string): string[] {
    return this.queue
      .ids()
      .map(split)
      .filter(([k]) => k === kind)
      .map(([, id]) => id);
  }
}

function split(key: string): [string, string] {
  const i = key.indexOf(':');
  return [key.slice(0, i), key.slice(i + 1)];
}

@Global()
@Module({ providers: [JobQueue], exports: [JobQueue] })
export class JobQueueModule {}
