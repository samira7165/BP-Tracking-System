import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import { existsSync, statSync } from 'fs';
import { basename, extname, join } from 'path';
import { AUDIO_DIR, SNAPSHOT_DIR } from '../common/paths';
import { RetakeError } from '../common/retake-error';

const TIMEOUT_MS = 10 * 60 * 1000;

export interface ExtractedAudio {
  path: string;
  durationSec?: number;
}

/**
 * Step 1: pulls a small mono MP3 out of the video with ffmpeg.
 * Only this audio is ever sent to the speech-to-text API, never the video.
 */
@Injectable()
export class AudioExtractorService {
  private readonly logger = new Logger(AudioExtractorService.name);
  private readonly ffmpegPath: string;

  constructor(config: ConfigService) {
    this.ffmpegPath = config.get<string>('FFMPEG_PATH') || this.bundledFfmpeg() || 'ffmpeg';
  }

  async extract(videoPath: string): Promise<ExtractedAudio> {
    if (!existsSync(videoPath)) throw new Error('The video file is missing on the server.');
    const out = join(AUDIO_DIR, basename(videoPath, extname(videoPath)) + '.mp3');
    let output: string;
    try {
      output = await this.run(['-y', '-i', videoPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', out]);
    } catch (e) {
      const message = (e as Error).message;
      this.logger.warn(`ffmpeg failed: ${message}`);
      serverProblem(e);
      if (/does not contain any stream/i.test(message)) throw new RetakeError('This video has no sound. Record again with the microphone on.');
      throw new RetakeError('The sound could not be read from this video. The file may be damaged. Record again.');
    }
    this.logger.log(`Extracted audio ${basename(out)} (${(statSync(out).size / 1024 / 1024).toFixed(2)} MB)`);
    return { path: out, durationSec: lastTimestamp(output) };
  }

  /**
   * Takes 3 pictures at a quarter, half and three quarters of the video, so the start and end
   * (getting ready, reaching for the stop button) are skipped. Saved as snapshots/<id>-1.jpg etc.
   */
  async snapshots(videoPath: string, id: string, durationSec = 0): Promise<{ n: number; atSec: number; path: string }[]> {
    const result = [];
    for (const [i, part] of [0.25, 0.5, 0.75].entries()) {
      const atSec = Math.round(durationSec * part * 10) / 10;
      const path = join(SNAPSHOT_DIR, `${id}-${i + 1}.jpg`);
      const scale = "scale='if(gt(iw,ih),min(1024,iw),-2)':'if(gt(iw,ih),-2,min(1024,ih))'";
      try {
        // -ss after -i: slower but exact, and works for browser recordings without an index
        await this.run(['-y', '-i', videoPath, '-ss', String(atSec), '-map', '0:v:0', '-frames:v', '1', '-vf', scale, '-q:v', '4', path]);
      } catch (e) {
        const message = (e as Error).message;
        this.logger.warn(`ffmpeg snapshot failed: ${message}`);
        serverProblem(e);
        if (/matches no streams|does not contain any stream/i.test(message)) {
          throw new RetakeError('This recording has no picture. Turn on the camera and record again.');
        }
        throw new RetakeError('The picture could not be read from this video. The file may be damaged. Record again.');
      }
      if (!existsSync(path)) throw new RetakeError('The picture could not be read from this video. The file may be damaged. Record again.');
      result.push({ n: i + 1, atSec, path });
    }
    return result;
  }

  /**
   * `count` evenly spaced frames in one pass (longest side 512 px), saved as <dir>/<prefix>-1.jpg etc.
   * Throws RetakeError when the video has no picture.
   */
  async frames(videoPath: string, dir: string, prefix: string, durationSec: number, count: number): Promise<{ n: number; atSec: number; path: string }[]> {
    const dur = Math.max(durationSec || 0, 1);
    const scale = "scale='if(gt(iw,ih),min(512,iw),-2)':'if(gt(iw,ih),-2,min(512,ih))'";
    try {
      await this.run(['-y', '-i', videoPath, '-map', '0:v:0', '-vf', `fps=${count}/${dur.toFixed(3)},${scale}`, '-frames:v', String(count), '-q:v', '5', join(dir, `${prefix}-%d.jpg`)]);
    } catch (e) {
      const message = (e as Error).message;
      this.logger.warn(`ffmpeg frames failed: ${message}`);
      serverProblem(e);
      if (/matches no streams|does not contain any stream/i.test(message)) throw new RetakeError('This answer has no picture. The camera has to be on.');
      throw new RetakeError('The picture could not be read from this video. The file may be damaged.');
    }
    const out = [];
    for (let n = 1; n <= count; n++) {
      const path = join(dir, `${prefix}-${n}.jpg`);
      if (existsSync(path)) out.push({ n, atSec: Math.round(((n - 0.5) * dur) / count * 10) / 10, path });
    }
    if (!out.length) throw new RetakeError('The picture could not be read from this video.');
    return out;
  }

  /** Length of a video in seconds, read by copying it to nowhere: recordings from a browser do not say how long they are. */
  async videoLength(videoPath: string): Promise<number> {
    try {
      return lastTimestamp(await this.run(['-i', videoPath, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'])) ?? 0;
    } catch (e) {
      serverProblem(e);
      return 0; // frames() says what is wrong with the file
    }
  }

  /** Long pauses (2 seconds or more of quiet) and how much of the time is speech. */
  speechTiming(audioPath: string, durationSec?: number): Promise<{ longPauses: number; silenceSec: number; talkRatio?: number }> {
    return new Promise((resolve) => {
      const proc = spawn(this.ffmpegPath, ['-i', audioPath, '-af', 'silencedetect=noise=-35dB:d=2', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT_MS });
      let longPauses = 0;
      let silenceSec = 0;
      let rest = '';
      proc.stderr.on('data', (d) => {
        const lines = (rest + d.toString()).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) {
          const m = /silence_duration: ([\d.]+)/.exec(line);
          if (m) {
            longPauses++;
            silenceSec += Number(m[1]);
          }
        }
      });
      const done = () => resolve({ longPauses, silenceSec: Math.round(silenceSec * 10) / 10, talkRatio: durationSec ? Math.max(0, Math.min(1, 1 - silenceSec / durationSec)) : undefined });
      proc.on('error', done); // timing is a nice-to-have; never fail the answer for it
      proc.on('close', done);
    });
  }

  private run(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const proc = spawn(this.ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT_MS });
      let stderr = '';
      proc.stderr.on('data', (d) => (stderr = (stderr + d.toString()).slice(-4000)));
      proc.on('error', reject);
      proc.on('close', (code) => (code === 0 ? resolve(stderr) : reject(new Error(`exit code ${code}: ${stderr.slice(-600)}`))));
    });
  }

  private bundledFfmpeg(): string | null {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const p = require('ffmpeg-static');
      return typeof p === 'string' ? p : null;
    } catch {
      return null;
    }
  }
}

/**
 * ffmpeg could not even start (not installed, or the server is out of memory). That is not the
 * recording's fault, so the brand promoter must not be asked to record again.
 */
function serverProblem(e: unknown) {
  const code = (e as NodeJS.ErrnoException).code ?? (/Cannot allocate memory|Out of memory/i.test((e as Error).message) ? 'out of memory' : '');
  if (!code) return;
  if (code === 'ENOENT') throw new Error('The video tool (ffmpeg) is not installed on the server.');
  throw new Error(`The server could not start the video tool (${code}). An admin can press Re-run later.`);
}

/** ffmpeg ends its output with the position it reached, e.g. "time=00:01:02.50". */
function lastTimestamp(output: string): number | undefined {
  const match = [...output.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop();
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : undefined;
}
