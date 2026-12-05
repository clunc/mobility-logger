import { text } from '@sveltejs/kit';
import { readHistory } from '$lib/server/historyStore';
import type { RequestHandler } from './$types';

import type { HistoryEntry } from '$lib/types';

function toCsv(rows: HistoryEntry[]) {
	const header = 'stretch,holdNumber,durationSeconds,timestamp,recordedAt,occurrenceDate,isExtra';
	const lines = rows.map((row) =>
		[`"${row.stretch.replaceAll('"', '""')}"`, row.holdNumber, row.durationSeconds, row.timestamp,
			row.recordedAt, row.occurrenceDate, Boolean(row.isExtra)].join(',')
	);
	return [header, ...lines].join('\n');
}

export const GET: RequestHandler = async () => {
	const history = await readHistory();
	return text(toCsv(history), {
		headers: {
			'Content-Type': 'text/csv',
			'Content-Disposition': 'attachment; filename="stretch-history.csv"'
		}
	});
};
