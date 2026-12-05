import type { HistoryEntry, HoldEntry, SessionStretch, StretchTemplate } from './types';

export const DEFAULT_HOLD_SECONDS = 65;

export const todayString = () => new Date().toDateString();

export function localDay(date = new Date()): string {
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

export function shiftDay(day: string, offset: number): string {
	const date = new Date(`${day}T12:00:00`);
	date.setDate(date.getDate() + offset);
	return localDay(date);
}

export const entryDay = (entry: HistoryEntry) =>
	entry.occurrenceDate ?? localDay(new Date(entry.timestamp));

export function entryTimes(day: string, now = new Date()) {
	const recordedAt = now.toISOString();
	if (day === localDay(now)) return { timestamp: recordedAt, occurrenceDate: day };

	const credited = new Date(now);
	const [year, month, date] = day.split('-').map(Number);
	credited.setFullYear(year, month - 1, date);
	return { timestamp: credited.toISOString(), recordedAt, occurrenceDate: day };
}

export function createSession(template: StretchTemplate[], history: HistoryEntry[], day = localDay()): SessionStretch[] {
	const prior = history.filter((entry) => !entry.isExtra && entryDay(entry) <= day);
	const selected = prior.filter((entry) => entryDay(entry) === day);

	const cloneHold = (stretchTemplate: StretchTemplate): SessionStretch => {
		const lastLogged = prior.find((h) => h.stretch === stretchTemplate.name);
		const defaultDurationSeconds = lastLogged
			? lastLogged.durationSeconds
			: stretchTemplate.defaultDurationSeconds ?? DEFAULT_HOLD_SECONDS;

		const totalHolds = Math.max(1, stretchTemplate.holdLabels?.length ?? 1);
		const holds: HoldEntry[] = Array.from({ length: totalHolds }, (_, idx) => {
			const holdNumber = idx + 1;
			const dayLog = selected.find(
				(h) =>
					h.stretch === stretchTemplate.name &&
					h.holdNumber === holdNumber
			);

			if (dayLog) {
				return {
					holdNumber,
					durationSeconds: dayLog.durationSeconds,
					completed: true,
					timestamp: dayLog.timestamp
				};
			}

			return {
				holdNumber,
				durationSeconds: defaultDurationSeconds,
				completed: false,
				timestamp: null
			};
		});

		return { ...stretchTemplate, holds };
	};

	return template.map(cloneHold);
}

export function formatTimestamp(isoString: string) {
	const date = new Date(isoString);
	const today = todayString();

	if (date.toDateString() === today) {
		return `Today, ${date.toLocaleTimeString('en-US', {
			hour: '2-digit',
			minute: '2-digit'
		})}`;
	}

	return date.toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

export function getHoldLabel(stretchName: string, holdNumber: number, template: StretchTemplate[]) {
	const entry = template.find((stretch) => stretch.name === stretchName);
	const label = entry?.holdLabels?.[holdNumber - 1];
	if (label) return label;
	if (entry?.holdLabels?.length) return `Hold ${holdNumber}`;
	return null;
}
