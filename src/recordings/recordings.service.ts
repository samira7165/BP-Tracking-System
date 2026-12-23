import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { join } from 'path';
import { SNAPSHOT_DIR } from '../common/paths';
import { friendlyGeminiError } from '../common/gemini';
import { RetakeError } from '../common/retake-error';
import { AppearanceService } from '../analysis/appearance.service';
import { AnalysisService } from '../analysis/analysis.service';
import { Script } from '../scripts/script.types';
import { Bp } from '../bps/bp.types';
import { ScriptsService } from '../scripts/scripts.service';
import { AudioExtractorService } from '../transcription/audio-extractor.service';
import { TranscriptionService } from '../transcription/transcription.service';
import { CreateRecordingDto } from './dto/create-recording.dto';
import { EventsService } from '../events/events.service';
import { JobQueue } from '../common/job-queue';
import { Recording } from './recording.types';
import { RecordingsStore } from './recordings.store';

const MAX_ATTEMPTS = 3;
const RECOVER_EVERY_MS = 30 * 1000;

@Injectable()
export class RecordingsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RecordingsService.name);
  /** Event test recordings of one BP for one event are taken one at a time, so a double tap cannot send two live presentations. */
  private readonly stepLocks = new Map<string, Promise<void>>();
  /** Takes go to the AI one by one, in the order they arrived. */
  private recoverTimer?: NodeJS.Timeout;

  constructor(
    private readonly store: RecordingsStore,
    private readonly jobs: JobQueue,
    private readonly scripts: ScriptsService,
    private readonly audio: AudioExtractorService,
    private readonly transcription: TranscriptionService,
    private readonly analysis: AnalysisService,
    private readonly appearance: AppearanceService,
    private readonly events: EventsService,
  ) {
    this.jobs.register('recording', (id) => this.process(id));
  }

  async onApplicationBootstrap() {
    await this.recover();
    this.recoverTimer = setInterval(() => void this.recover(), RECOVER_EVERY_MS);
  }

  onModuleDestroy() {
    clearInterval(this.recoverTimer);
  }

  /** Continues the line after the server or the database went down. */
  private async recover() {
    try {
      // Looked up first: one that finishes while we ask the database must not be added again
      const known = new Set(this.jobs.ids('recording'));
      const lost = (await this.store.unfinished()).filter((r) => !known.has(r.id) && !this.jobs.has('recording', r.id));
      for (const rec of lost) {
        if (rec.attempts >= MAX_ATTEMPTS) {
          await this.store.update(rec.id, { status: 'failed', error: 'The server stopped several times while checking this recording. Press Re-run to try again.' });
        } else {
          await this.store.update(rec.id, { status: 'queued' });
          this.jobs.add('recording', rec.id);
        }
      }
      if (lost.length) this.logger.log(`Continuing with ${lost.length} unfinished recording(s)`);
    } catch {
      // Database is off: logged there, tried again later
    }
  }

  async create(file: Express.Multer.File, dto: CreateRecordingDto, bp?: Bp): Promise<Recording> {
    const unlock = bp && dto.eventId && (dto.purpose === 'readiness' || dto.purpose === 'live') ? await this.lockStep(`${bp.id}/${dto.eventId}`) : undefined;
    try {
      return await this.save(file, dto, bp);
    } finally {
      unlock?.();
    }
  }

  private async lockStep(key: string): Promise<() => void> {
    const before = this.stepLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = before.then(() => new Promise<void>((r) => (release = r)));
    this.stepLocks.set(key, mine);
    await before;
    await Promise.resolve(); // release is set once mine has started
    return () => {
      release();
      if (this.stepLocks.get(key) === mine) this.stepLocks.delete(key);
    };
  }

  private async save(file: Express.Multer.File, dto: CreateRecordingDto, bp?: Bp): Promise<Recording> {
    let script: Script;
    try {
      script = await this.scriptFor(dto);
      if (bp && dto.eventId && !(await this.store.isOnEvent(bp.id, dto.eventId))) throw new BadRequestException('You are not on this event (any more). Choose another event, then send again.');
      // A step of the event test: only when it is open, and only with the event's script
      if (dto.purpose) {
        if (!bp || !dto.eventId) throw new BadRequestException('Open the recorder from your event on the Tasks page, then record again.');
        await this.events.assertStepOpen(bp, dto.eventId, dto.purpose, script.id);
      }
    } catch (e) {
      // Multer has already written the file, so don't leave it behind.
      await unlink(file.path).catch(() => undefined);
      throw e;
    }

    const now = new Date().toISOString();
    const rec: Recording = {
      id: randomUUID(),
      title: script.title,
      scriptId: script.id,
      speaker: bp?.name ?? (dto.speaker?.trim() || undefined),
      bpId: bp?.id,
      eventId: (bp && dto.eventId) || undefined,
      purpose: (bp && dto.eventId && dto.purpose) || undefined,
      createdAt: now,
      updatedAt: now,
      status: 'queued',
      queuedAt: now,
      script: script.text,
      language: script.language,
      keywords: script.keywords,
      mode: script.recordingMode === 'audio' ? 'audio' : 'video',
      video: {
        fileName: file.filename,
        path: file.path,
        mimeType: file.mimetype,
        sizeBytes: file.size,
        originalName: file.originalname,
      },
    };
    try {
      await this.store.insert(rec);
    } catch (e) {
      await unlink(file.path).catch(() => undefined);
      throw e;
    }
    this.logger.log(`Saved ${rec.mode} ${rec.id} (${(file.size / 1024 / 1024).toFixed(1)} MB)`);

    // The client polls for its place in line and the result.
    this.jobs.add('recording', rec.id);
    return rec;
  }

  /** The script text always comes from the admin's copy, never from the uploader. */
  private async scriptFor(dto: CreateRecordingDto): Promise<Script> {
    const script = (await this.scripts.active()).find((s) => s.id === dto.scriptId);
    if (!script) throw new NotFoundException('This script is no longer available. Please choose another one.');
    if (dto.scriptVersion && dto.scriptVersion !== script.updatedAt) {
      throw new ConflictException(
        'The script was changed while you were recording. Read the new version, then record again or send this one.',
      );
    }
    return script;
  }

  async list(eventId?: string) {
    return (await this.store.list({ eventId })).map((r) => ({ ...r, queue: this.jobs.position('recording', r.id) ?? undefined }));
  }

  /** One BP's own timetable: when, for which event, which script, and whether it arrived. The result only for event tests. */
  async mine(bp: Bp) {
    return (await this.store.list({ bpId: bp.id })).map((r) => ({ ...this.toPromoter(r), eventId: r.eventId, eventTitle: r.eventTitle, mode: r.mode, durationSec: r.durationSec, score: r.purpose && r.status === 'done' ? r.overallScore : undefined }));
  }

  async get(id: string): Promise<Recording> {
    const rec = await this.store.get(id);
    if (!rec) throw new NotFoundException(`Recording ${id} not found`);
    return rec;
  }

  async reprocess(id: string) {
    const rec = await this.get(id);
    if (this.jobs.has('recording', id)) return rec; // already waiting or being checked
    await this.store.update(id, {
      status: 'queued',
      queuedAt: new Date().toISOString(),
      attempts: 0,
      error: undefined,
      needsRetake: undefined,
      report: undefined,
      transcript: undefined,
    });
    this.jobs.add('recording', id);
    return this.get(id);
  }

  async remove(id: string) {
    const rec = await this.get(id);
    this.jobs.remove('recording', id);
    await unlink(rec.video.path).catch(() => undefined);
    for (const n of [1, 2, 3]) await unlink(this.snapshotPath(id, n)).catch(() => undefined);
    await this.store.remove(id);
  }

  snapshotPath(id: string, n: number): string {
    return join(SNAPSHOT_DIR, `${id}-${n}.jpg`);
  }

  /** The pipeline: 1. video -> audio + 3 snapshots, 2. audio -> text, 3. snapshots -> attire and body language, 4. text -> script report */
  private async process(id: string): Promise<boolean> {
    const rec = await this.store.get(id);
    if (!rec) return false; // deleted while waiting
    try {
      await this.store.update(id, { status: 'extracting_audio', attempts: (rec.attempts ?? 0) + 1 });
      const audio = await this.audio.extract(rec.video.path);
      let transcript;
      let shots: { n: number; atSec: number; path: string }[] = [];
      const withPicture = rec.mode !== 'audio';
      try {
        // Audio-only scripts: no picture to check
        if (withPicture) shots = await this.audio.snapshots(rec.video.path, id, audio.durationSec);
        await this.store.update(id, { status: 'transcribing' });
        transcript = await this.transcription.transcribe(audio, rec.language);
      } finally {
        // Only needed for this step; a re-run extracts it again
        await unlink(audio.path).catch(() => undefined);
      }

      await this.store.update(id, { transcript, status: withPicture ? 'checking_snapshots' : 'analyzing' });
      // The snapshots are kept so the admin can see what the AI saw
      const appearance = withPicture
        ? await this.appearance.review(
            shots.map(({ n, atSec }) => ({ n, atSec })),
            shots.map((s) => s.path),
          )
        : undefined;

      await this.store.update(id, { status: 'analyzing' });
      const report = { ...(await this.analysis.analyze(rec.script, transcript.text, rec.language ?? transcript.language, rec.keywords ?? [])), appearance };
      await this.store.update(id, { report, status: 'done' });
      this.logger.log(`Recording ${id} done: ${report.verdict} (${report.overallScore}/100)`);
      return true;
    } catch (e) {
      // Database went away: recover() puts it back in line
      if (e instanceof ServiceUnavailableException) throw e;
      const message = friendlyGeminiError(e);
      this.logger.error(`Recording ${id} failed: ${message}`);
      await this.store.update(id, { status: 'failed', error: message, needsRetake: e instanceof RetakeError });
      return false;
    }
  }

  /**
   * What a brand promoter may know: that it arrived, or that it has to be recorded again.
   * Event tests also give the AI's result, so the BP knows whether they are ready.
   */
  toPromoter(rec: Pick<Recording, 'id' | 'title' | 'createdAt' | 'status' | 'needsRetake' | 'error'> & Partial<Pick<Recording, 'purpose' | 'report' | 'mode'>>) {
    const finished = rec.status === 'done' || rec.status === 'failed';
    const status = rec.status === 'failed' && rec.needsRetake ? 'retake' : finished ? 'received' : 'checking';
    const r = rec.purpose && rec.status === 'done' ? rec.report : undefined;
    return {
      id: rec.id,
      title: rec.title,
      createdAt: rec.createdAt,
      status,
      message: status === 'retake' ? rec.error : undefined,
      purpose: rec.purpose,
      queue: !finished && rec.purpose ? (this.jobs.position('recording', rec.id) ?? undefined) : undefined,
      result: r && {
        score: r.overallScore,
        verdict: r.verdict,
        summary: r.summary,
        missingParts: r.missingParts,
        suggestions: r.suggestions,
        keywords: r.keywords?.map(({ keyword, said }) => ({ keyword, said })),
        appearance: r.appearance && !r.appearance.error ? { score: r.appearance.score, summary: r.appearance.summary, strengths: r.appearance.strengths, improvements: r.appearance.improvements } : undefined,
      },
    };
  }

  /** What the dashboard shows (hides the server file path). */
  toAdmin(rec: Recording) {
    const { video, attempts: _attempts, ...rest } = rec;
    return {
      ...rest,
      queue: this.jobs.position('recording', rec.id) ?? undefined,
      videoUrl: `/api/admin/recordings/${rec.id}/video`,
      video: { mimeType: video.mimeType, sizeBytes: video.sizeBytes, originalName: video.originalName },
    };
  }
}
