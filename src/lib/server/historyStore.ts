import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { HistoryEntry } from '$lib/types';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'stretch.db');

let schemaReady = false;

async function openDb() {
	await mkdir(DATA_DIR, { recursive: true });
	const db = new Database(DB_FILE);
	try {
		if (schemaReady) return db;
		db.pragma('journal_mode = WAL');
		db.transaction(() => {
			db.exec(`CREATE TABLE IF NOT EXISTS history (
				stretch TEXT NOT NULL, holdNumber INTEGER NOT NULL,
				durationSeconds INTEGER NOT NULL, timestamp TEXT NOT NULL,
				recordedAt TEXT, occurrenceDate TEXT, isExtra INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (stretch, holdNumber, timestamp)
			)`);
			const columns = db.pragma('table_info(history)') as { name: string }[];
			const names = new Set(columns.map((column) => column.name));
			if (!names.has('recordedAt')) db.exec('ALTER TABLE history ADD COLUMN recordedAt TEXT');
			if (!names.has('occurrenceDate')) db.exec('ALTER TABLE history ADD COLUMN occurrenceDate TEXT');
			if (!names.has('isExtra')) db.exec('ALTER TABLE history ADD COLUMN isExtra INTEGER NOT NULL DEFAULT 0');
		}).immediate();
		schemaReady = true;
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}

export async function readHistory(): Promise<HistoryEntry[]> {
	const db = await openDb();
	try {
		const rows = db.prepare(`SELECT stretch, holdNumber, durationSeconds, timestamp, recordedAt, occurrenceDate, isExtra
			FROM history ORDER BY datetime(timestamp) DESC, timestamp DESC`).all() as (Omit<HistoryEntry, 'isExtra'> & { isExtra: number })[];
		return rows.map((row) => ({ ...row, isExtra: Boolean(row.isExtra) }));
	} finally {
		db.close();
	}
}

async function writeHistory(entries: HistoryEntry[], replace: boolean) {
	const db = await openDb();
	try {
		const insert = db.prepare(`INSERT INTO history (stretch, holdNumber, durationSeconds, timestamp, recordedAt, occurrenceDate, isExtra)
			VALUES (@stretch, @holdNumber, @durationSeconds, @timestamp, @recordedAt, @occurrenceDate, @isExtra)`);
		db.transaction(() => {
			if (replace) db.exec('DELETE FROM history');
			for (const entry of entries) {
				insert.run({ ...entry, recordedAt: entry.recordedAt ?? null, occurrenceDate: entry.occurrenceDate ?? null, isExtra: entry.isExtra ? 1 : 0 });
			}
		})();
	} finally {
		db.close();
	}
}

export const appendHistory = (entries: HistoryEntry[]) => writeHistory(entries, false);
export const replaceHistory = (entries: HistoryEntry[]) => writeHistory(entries, true);

export async function deleteHistoryEntry(entry: Pick<HistoryEntry, 'stretch' | 'holdNumber' | 'timestamp'>) {
	const db = await openDb();
	try {
		return db.prepare('DELETE FROM history WHERE stretch = @stretch AND holdNumber = @holdNumber AND timestamp = @timestamp')
			.run(entry).changes;
	} finally {
		db.close();
	}
}

export function isValidEntry(value: unknown): value is HistoryEntry {
	if (!value || typeof value !== 'object') return false;
	const entry = value as Record<string, unknown>;
	const day = entry.occurrenceDate;
	return typeof entry.stretch === 'string' && typeof entry.holdNumber === 'number' &&
		typeof entry.durationSeconds === 'number' && typeof entry.timestamp === 'string' &&
		(entry.recordedAt == null || (typeof entry.recordedAt === 'string' && Number.isFinite(Date.parse(entry.recordedAt)))) &&
		(day == null || (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
			Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day)) &&
		(entry.isExtra === undefined || typeof entry.isExtra === 'boolean');
}
