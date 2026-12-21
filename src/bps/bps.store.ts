import { Injectable } from '@nestjs/common';
import { DatabaseService, Row } from '../database/database.service';
import { Bp, BpStatus } from './bp.types';

/** The account with its password hash, for signing in only. Never sent to a browser. */
export type BpWithHash = Bp & { passwordHash: string };

@Injectable()
export class BpsStore {
  constructor(private readonly db: DatabaseService) {}

  /** People waiting for approval first, then by name. */
  async list(): Promise<Bp[]> {
    const rows = await this.db.query("SELECT * FROM bps ORDER BY (status = 'pending') DESC, name, id");
    return rows.map((r) => toBp(r));
  }

  async get(id: string): Promise<BpWithHash | undefined> {
    const [row] = await this.db.query('SELECT * FROM bps WHERE id = ?', [id]);
    return row && { ...toBp(row), passwordHash: row.password_hash };
  }

  async byPhone(phone: string): Promise<BpWithHash | undefined> {
    const [row] = await this.db.query('SELECT * FROM bps WHERE phone = ?', [phone]);
    return row && { ...toBp(row), passwordHash: row.password_hash };
  }

  async insert(b: BpWithHash) {
    await this.db.query('INSERT INTO bps SET ?', [
      { id: b.id, name: b.name, phone: b.phone, password_hash: b.passwordHash, division: b.division, district: b.district, status: b.status, created_at: new Date(b.createdAt) },
    ]);
  }

  async setStatus(id: string, status: BpStatus) {
    await this.db.query('UPDATE bps SET status = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [status, id]);
  }

  async setPassword(id: string, passwordHash: string) {
    await this.db.query('UPDATE bps SET password_hash = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [passwordHash, id]);
  }

  async signedIn(id: string) {
    await this.db.query('UPDATE bps SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [id]);
  }

  async remove(id: string) {
    await this.db.query('DELETE FROM bps WHERE id = ?', [id]);
  }
}

const toBp = (r: Row): Bp => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  division: r.division,
  district: r.district,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  lastLoginAt: r.last_login_at?.toISOString(),
});
