import { BadRequestException } from '@nestjs/common';
import { docxText } from './docx-text';

/** Text sent to the AI is cut here (roughly 100 pages). */
const MAX_TEXT_CHARS = 300_000;

export type Source = { kind: 'pdf'; cut: false } | { kind: 'docx' | 'text'; text: string; cut: boolean };

/** An uploaded PDF, Word or text file: what it is, and the text of the last two. */
export function readSource(file: Express.Multer.File, minLength = 50): Source {
  const b = file.buffer;
  if (!b || b.length < 8) throw new BadRequestException('The file is empty.');
  const name = (file.originalname || '').toLowerCase();
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return { kind: 'pdf', cut: false };
  if (b.readUInt32LE(0) === 0xe011cfd0) throw new BadRequestException('Old Word files (.doc) cannot be read. Save it as .docx or PDF and try again.');
  let kind: 'docx' | 'text';
  let text: string | null;
  if (b.subarray(0, 2).toString('latin1') === 'PK') {
    kind = 'docx';
    text = docxText(b);
    if (text === null) throw new BadRequestException('This file could not be read. Upload a PDF, a Word file (.docx) or a text file.');
  } else if (/\.(txt|md)$/.test(name) || /^text\//.test(file.mimetype)) {
    kind = 'text';
    text = b.toString('utf8').replace(/^\uFEFF/, '');
  } else {
    throw new BadRequestException('Upload a PDF, a Word file (.docx) or a text file.');
  }
  text = text.trim();
  if (text.length < minLength) throw new BadRequestException('There is almost no text in this file. If it is scanned pages, upload it as a PDF instead.');
  const cut = text.length > MAX_TEXT_CHARS;
  return { kind, text: cut ? text.slice(0, MAX_TEXT_CHARS) : text, cut };
}
