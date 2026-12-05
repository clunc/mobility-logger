import { json } from '@sveltejs/kit';
import { replaceHistory, isValidEntry } from '$lib/server/historyStore';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const payload =
		(body as { history?: unknown; entries?: unknown })?.history ??
		(body as { history?: unknown; entries?: unknown })?.entries;

	if (!Array.isArray(payload) || !payload.every(isValidEntry)) {
		return json({ error: 'Invalid history payload' }, { status: 400 });
	}

	await replaceHistory(payload);

	return json({ ok: true, count: payload.length });
};
