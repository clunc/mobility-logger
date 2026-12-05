<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import DayNavigation from '$lib/components/DayNavigation.svelte';
	import ExtraStretch from '$lib/components/ExtraStretch.svelte';
	import StretchCard from '$lib/components/StretchCard.svelte';
	import HistoryList from '$lib/components/HistoryList.svelte';
	import StretchTimer from '$lib/components/StretchTimer.svelte';
	import { appendHistory, deleteHistoryEntry, fetchHistory } from '$lib/api/history';
	import { createSession, entryDay, entryTimes, localDay, shiftDay } from '$lib/stretch';
	import type { HistoryEntry, SessionStretch, StretchTemplate } from '$lib/types';
	import type { PageData } from './$types';
	import { invalidateAll, replaceState } from '$app/navigation';

	export let data: PageData;

	let history: HistoryEntry[] = [];
	let currentSession: SessionStretch[] = [];
	let holdTimeRemaining = 0;
	let holdTimerStatus: 'idle' | 'active' | 'warning' | 'done' = 'idle';
	let holdTimerInterval: ReturnType<typeof setInterval> | null = null;
	let holdHideTimeout: ReturnType<typeof setTimeout> | null = null;
	let activeHold: HistoryEntry | null = null;
	let today = localDay();
	let selectedDay = today;
	let saving = false;
	let fetchGeneration = 0;
	let templateWatcher: ReturnType<typeof setInterval> | null = null;
	let pollInterval: ReturnType<typeof setInterval> | null = null;
	let ready = false;
	let loadError = '';
	let templateVersion = data.templateVersion;
	type RegimenMode = 'auto' | 'short' | 'full';
	let regimenMode: RegimenMode = 'auto';
	const autoRegimenByWeekDay = new Map<number, 'short' | 'full'>([
		...data.regimenConfig.regimens.short.autoWeekDays.map((day) => [day, 'short'] as const),
		...data.regimenConfig.regimens.full.autoWeekDays.map((day) => [day, 'full'] as const)
	]);
	const getEffectiveRegimen = (mode: RegimenMode, weekDay: number) =>
		mode === 'auto' ? (autoRegimenByWeekDay.get(weekDay) ?? 'short') : mode;
	const getRegimenTemplate = (template: StretchTemplate[], regimen: 'short' | 'full') => {
		const order = data.regimenConfig.regimens[regimen].order;
		const lookup = new Map(template.map((stretch) => [stretch.id, stretch]));
		const missing = order.filter((id) => !lookup.has(id));
		const filtered = order.map((id) => lookup.get(id)).filter(Boolean) as StretchTemplate[];
		return { template: filtered, missing };
	};
	let regimenMissing: string[] = [];
	const resolveMissingLabel = (id: string) => {
		const stretch = data.stretchTemplate.find((entry) => entry.id === id);
		return stretch ? `${stretch.name} (${id})` : id;
	};

	function rebuildSession(keepEdits: boolean) {
		const weekDay = new Date(`${selectedDay}T12:00:00`).getDay();
		const regimen = getEffectiveRegimen(regimenMode, weekDay);
		const { template, missing } = getRegimenTemplate(data.stretchTemplate, regimen);
		if (activeHold && entryDay(activeHold) === selectedDay && !template.some((item) => item.name === activeHold?.stretch)) {
			const activeStretch = data.stretchTemplate.find((item) => item.name === activeHold?.stretch);
			if (activeStretch) template.push(activeStretch);
		}
		const session = createSession(template, history, selectedDay);
		regimenMissing = missing;
		currentSession = keepEdits ? mergeInProgressSession(session) : session;
	}

	function selectDay(day: string) {
		today = localDay();
		if (day > today || day === selectedDay) return;
		selectedDay = day;
		const url = new URL(window.location.href);
		if (day === today) url.searchParams.delete('day');
		else url.searchParams.set('day', day);
		replaceState(url, {});
		rebuildSession(false);
	}

	function swipeDays(node: HTMLElement) {
		let start: Touch | undefined;
		function begin(event: TouchEvent) {
			const target = event.target as Element;
			start = event.touches.length === 1 && !target.closest('input, select, button, summary, a')
				? event.touches[0] : undefined;
		}
		function end(event: TouchEvent) {
			const touch = event.changedTouches[0];
			if (!start || !touch) return;
			const dx = touch.clientX - start.clientX;
			const dy = touch.clientY - start.clientY;
			start = undefined;
			if (ready && !event.touches.length && Math.abs(dx) >= 60 && Math.abs(dx) > 2 * Math.abs(dy)) {
				selectDay(shiftDay(selectedDay, dx > 0 ? -1 : 1));
			}
		}
		function cancel() { start = undefined; }
		node.addEventListener('touchstart', begin, { passive: true });
		node.addEventListener('touchend', end, { passive: true });
		node.addEventListener('touchcancel', cancel);
		return { destroy() {
			node.removeEventListener('touchstart', begin);
			node.removeEventListener('touchend', end);
			node.removeEventListener('touchcancel', cancel);
		} };
	}

	onMount(() => {
		today = localDay();
		const url = new URL(window.location.href);
		const requested = url.searchParams.get('day');
		selectedDay = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today &&
			localDay(new Date(`${requested}T12:00:00`)) === requested ? requested : today;
		void syncHistory();
		pollInterval = setInterval(syncHistory, 15000);
		if (import.meta.env.DEV) startTemplateWatcher();
	});

	onDestroy(() => {
		if (holdTimerInterval) clearInterval(holdTimerInterval);
		if (holdHideTimeout) clearTimeout(holdHideTimeout);
		if (pollInterval) clearInterval(pollInterval);
		if (templateWatcher) clearInterval(templateWatcher);
	});

	async function syncHistory() {
		today = localDay();
		if (saving) return;
		const generation = ++fetchGeneration;
		try {
			const latest = await fetchHistory();
			if (generation !== fetchGeneration) return;
			history = latest;
			loadError = '';
			resumeActiveTimerFromHistory();
			rebuildSession(ready);
		} catch (error) {
			if (generation !== fetchGeneration) return;
			console.error(error);
			loadError = 'Could not load stretch history.';
		} finally {
			if (generation === fetchGeneration) ready = true;
		}
	}

	function adjustDuration(stretchIdx: number, holdIdx: number, delta: number) {
		const hold = currentSession[stretchIdx].holds[holdIdx];
		if (hold.completed) return;

		const next = Math.max(0, (hold.durationSeconds || 0) + delta);
		hold.durationSeconds = Math.round(next);
		currentSession = [...currentSession];
	}

	function setDurationFromInput(stretchIdx: number, holdIdx: number, value: number | null) {
		const hold = currentSession[stretchIdx].holds[holdIdx];
		if (hold.completed) return;

		hold.durationSeconds = value === null ? NaN : Math.round(value);
		currentSession = [...currentSession];
	}

	async function handleHoldAction(stretchIdx: number, holdIdx: number) {
		const hold = currentSession[stretchIdx].holds[holdIdx];

		if (!Number.isFinite(hold.durationSeconds) || hold.durationSeconds <= 0) {
			alert('Please enter a valid duration');
			return;
		}

		const stretch = currentSession[stretchIdx];
		await changeEntry({
			stretch: stretch.name, holdNumber: hold.holdNumber, durationSeconds: hold.durationSeconds,
			...entryTimes(selectedDay)
		}, false);
	}

	function logExtra(stretch: string, holdNumber: number, durationSeconds: number) {
		const now = new Date();
		return changeEntry({
			stretch, holdNumber, durationSeconds, isExtra: true,
			...entryTimes(selectedDay, now), recordedAt: now.toISOString()
		}, false);
	}

	function undoHold(stretchIdx: number, holdIdx: number) {
		const stretch = currentSession[stretchIdx];
		const hold = stretch.holds[holdIdx];
		const entry = history.find((item) => item.stretch === stretch.name &&
			item.holdNumber === hold.holdNumber && item.timestamp === hold.timestamp);
		if (entry) void changeEntry(entry, true);
	}

	async function changeEntry(entry: HistoryEntry, remove: boolean) {
		if (saving) return false;
		saving = true;
		fetchGeneration++;
		try {
			if (remove) {
				await deleteHistoryEntry(entry);
				history = history.filter((item) => item.stretch !== entry.stretch ||
					item.holdNumber !== entry.holdNumber || item.timestamp !== entry.timestamp);
			} else {
				await appendHistory([entry]);
				history = [entry, ...history].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
			}
			loadError = '';
			resumeActiveTimerFromHistory();
			rebuildSession(true);
			return true;
		} catch (error) {
			console.error(error);
			loadError = remove ? 'Could not undo that hold.' : 'Could not save that hold.';
			return false;
		} finally {
			saving = false;
		}
	}

	function resetHoldTimer() {
		if (holdTimerInterval) clearInterval(holdTimerInterval);
		if (holdHideTimeout) clearTimeout(holdHideTimeout);

		holdTimerInterval = null;
		holdHideTimeout = null;
		holdTimerStatus = 'idle';
		holdTimeRemaining = 0;
		activeHold = null;
	}

	function startTimerForEntry(entry: HistoryEntry) {
		resetHoldTimer();
		const endsAt = Date.parse(entry.recordedAt ?? entry.timestamp) + entry.durationSeconds * 1000;
		const now = Date.now();
		activeHold = entry;
		holdTimeRemaining = Math.round((endsAt - now) / 1000);
		holdTimerStatus = holdTimeRemaining <= 5 ? 'warning' : 'active';

		holdTimerInterval = setInterval(() => {
			const remainingMs = endsAt - Date.now();
			holdTimeRemaining = Math.max(0, Math.round(remainingMs / 1000));

			if (holdTimeRemaining <= 0) {
				holdTimerStatus = 'done';
				if (holdTimerInterval) {
					clearInterval(holdTimerInterval);
					holdTimerInterval = null;
				}

				holdHideTimeout = setTimeout(() => {
					holdTimerStatus = 'idle';
					activeHold = null;
				}, 3000);
			} else if (holdTimeRemaining <= 5) {
				holdTimerStatus = 'warning';
			}
		}, 1000);
	}

	function resumeActiveTimerFromHistory() {
		const now = Date.now();
		const started = (entry: HistoryEntry) => Date.parse(entry.recordedAt ?? entry.timestamp);
		const latestActive = history.filter((entry) => !entry.isExtra && started(entry) <= now &&
			started(entry) + entry.durationSeconds * 1000 > now)
			.sort((a, b) => started(b) - started(a))[0];
		if (!latestActive) {
			if (activeHold && holdTimerStatus !== 'done') resetHoldTimer();
			return;
		}
		if (activeHold?.timestamp === latestActive.timestamp && activeHold.stretch === latestActive.stretch &&
			activeHold.holdNumber === latestActive.holdNumber) return;
		startTimerForEntry(latestActive);
	}

	function mergeInProgressSession(newSession: SessionStretch[]): SessionStretch[] {
		return newSession.map((stretch) => {
			const current = currentSession.find((s) => s.name === stretch.name);
			if (!current) return stretch;

			const holds = stretch.holds.map((hold) => {
				const currentHold = current.holds.find((h) => h.holdNumber === hold.holdNumber);
				if (!currentHold) return hold;

				if (!hold.completed && !currentHold.completed) {
					const durationSeconds = Number.isFinite(currentHold.durationSeconds)
						? currentHold.durationSeconds
						: hold.durationSeconds;
					return { ...hold, durationSeconds };
				}

				return hold;
			});

			return { ...stretch, holds };
		});
	}

	$: dayHistory = history.filter((entry) => entryDay(entry) === selectedDay);
	$: dayLabel = selectedDay === today ? 'Today' : new Date(`${selectedDay}T12:00:00`).toLocaleDateString(undefined, {
		month: 'short', day: 'numeric'
	});
	$: holdTimerLabel = holdTimerStatus === 'done' ? 'Hold complete'
		: `${Math.floor(holdTimeRemaining / 60)}:${String(holdTimeRemaining % 60).padStart(2, '0')}`;
	$: isActiveHold = (stretchIdx: number, holdIdx: number) => {
		const stretch = currentSession[stretchIdx];
		const hold = stretch?.holds[holdIdx];
		return !!activeHold && activeHold.stretch === stretch?.name && activeHold.holdNumber === hold?.holdNumber &&
			activeHold.timestamp === hold?.timestamp;
	};

	$: totalHolds = currentSession.reduce((sum, stretch) => sum + stretch.holds.length, 0);
	$: completedHolds = currentSession.reduce(
		(sum, stretch) => sum + stretch.holds.filter((hold) => hold.completed).length,
		0
	);
	$: completionPercent = totalHolds === 0 ? 0 : Math.round((completedHolds / totalHolds) * 100);

	$: creditedDays = new Set(history.map(entryDay).filter((day) => day <= selectedDay));
	function streakAt(days: Set<string>) {
		let cursor = [...days].sort().at(-1);
		let streak = 0;
		while (cursor && days.has(cursor)) {
			streak++;
			cursor = shiftDay(cursor, -1);
		}
		return streak;
	}
	$: streakDays = streakAt(creditedDays);
	$: streakOnDay = creditedDays.has(selectedDay);
	$: monthlyAccordance = Math.round(100 * [...creditedDays].filter((day) =>
		day.slice(0, 7) === selectedDay.slice(0, 7)).length / Number(selectedDay.slice(-2)));
	$: holdLabelsMap = Object.fromEntries(
		data.stretchTemplate.map((stretch) => [stretch.name, stretch.holdLabels ?? []])
	);
	$: weekDay = new Date(`${selectedDay}T12:00:00`).getDay();
	$: autoRegimenLabel = `Auto (${data.regimenConfig.regimens[getEffectiveRegimen('auto', weekDay)].label.toLowerCase()})`;

	function startTemplateWatcher() {
		templateWatcher = setInterval(async () => {
			try {
				const res = await fetch('/api/stretch-template-version', { cache: 'no-store' });
				if (!res.ok) return;
				const { version } = (await res.json()) as { version?: number };
				if (typeof version === 'number' && version !== templateVersion) {
					templateVersion = version;
					await invalidateAll();
				}
			} catch (error) {
				console.error('Template watch failed', error);
			}
		}, 2000);
	}
</script>

<svelte:head>
	<title>Stretch Logger</title>
</svelte:head>

<div class="page" use:swipeDays>
	<nav class="navbar">
		<div class="navbar-top-row">
			<h1>🧘 Stretch Logger</h1>
			<div class="badges">
				<div class={`summary-pill streak ${streakOnDay ? 'on' : 'off'}`} aria-live="polite">
					<span class="pill-icon">{streakOnDay ? '🔥' : '🕯️'}</span>
					<span>{streakDays} day{streakDays === 1 ? '' : 's'} streak</span>
				</div>
				<div class="summary-pill" aria-live="polite">
					<span class="pill-icon">🎯</span>
					<span>{monthlyAccordance}% month</span>
				</div>
			</div>
		</div>
		<div class="navbar-controls">
			<label class="regimen-select">
				<span>Regimen</span>
				<select value={regimenMode} on:change={(event) => {
					regimenMode = event.currentTarget.value as RegimenMode;
					rebuildSession(true);
				}} aria-label="Regimen">
					<option value="auto">{autoRegimenLabel}</option>
					<option value="short">{data.regimenConfig.regimens.short.label}</option>
					<option value="full">{data.regimenConfig.regimens.full.label}</option>
				</select>
			</label>
			<platform-theme-switch></platform-theme-switch>
		</div>
	</nav>

	{#if !ready}
		<div class="content">
			<p class="loading">Loading your stretches...</p>
		</div>
	{:else}
		<div class="content">
			<DayNavigation day={selectedDay} {today} onSelect={selectDay} />
			{#if loadError}
				<div class="alert">{loadError}</div>
			{/if}
			{#if regimenMissing.length}
				<div class="alert">
					Regimen list missing from template: {regimenMissing.map(resolveMissingLabel).join(', ')}
				</div>
			{/if}
			<section class="summary">
				<div class="summary-card">
					<div class="summary-label">{dayLabel}</div>
					<div class="summary-value">{completionPercent}%</div>
					<div class="summary-sub">
						{completedHolds} / {totalHolds} holds
					</div>
				</div>
				<div class="summary-card">
			<div class="summary-label">Streak</div>
			<div class="summary-value">{streakDays}</div>
			<div class="summary-sub">
				{streakOnDay ? 'On fire' : 'Log a hold for this day'}
			</div>
		</div>
				<div class="summary-card">
					<div class="summary-label">Monthly Accordance</div>
					<div class="summary-value">{monthlyAccordance}%</div>
					<div class="summary-sub">Through {dayLabel}</div>
				</div>
			</section>
			<fieldset class="entries" disabled={saving}>
				{#key selectedDay}
					<ExtraStretch templates={data.stretchTemplate} {dayLabel} onLog={logExtra} />
				{/key}
				{#each currentSession as stretch, stretchIdx}
					<StretchCard
						{stretch}
						{stretchIdx}
						onAdjustDuration={adjustDuration}
						onSetDuration={setDurationFromInput}
						onLogHold={handleHoldAction}
						onUndoHold={undoHold}
						{isActiveHold}
						timerStatus={holdTimerStatus}
					/>
				{/each}

				<HistoryList entries={dayHistory} {holdLabelsMap} {dayLabel} onUndoExtra={(entry) => changeEntry(entry, true)} />
			</fieldset>
		</div>
	{/if}

	<StretchTimer status={holdTimerStatus} label={holdTimerLabel} />
</div>

<style>
	:global(*) {
		margin: 0;
		padding: 0;
		box-sizing: border-box;
	}

	:global(body) {
		font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
		background: linear-gradient(180deg, light-dark(#f8fbff, var(--night-page-top)) 0%, light-dark(#f4f7fb, var(--night-page-middle)) 40%, light-dark(#eef2f7, var(--night-page)) 100%);
		padding-bottom: 120px;
		color: light-dark(#0f172a, var(--night-text));
	}

	.entries { border: 0; min-width: 0; }

	.page {
		touch-action: pan-y pinch-zoom;
		min-height: 100vh;
	}

	.navbar {
		background: light-dark(#ffffff, var(--night-surface));
		color: light-dark(#0f172a, var(--night-text));
		padding: 14px 20px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		position: sticky;
		top: 0;
		z-index: 100;
		box-shadow: 0 2px 12px rgba(15, 23, 42, 0.08);
		border-bottom: 1px solid light-dark(#e2e8f0, var(--night-line));
	}

	.navbar-top-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
	}

	.navbar h1 {
		font-size: 19px;
		font-weight: 700;
	}

	.navbar-controls {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.regimen-select {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		background: light-dark(#f8fafc, var(--night-inset));
		border: 1px solid light-dark(#e2e8f0, var(--night-line));
		border-radius: 999px;
		padding: 6px 10px;
		font-size: 12px;
		font-weight: 700;
		color: light-dark(#334155, var(--night-secondary));
	}

	.regimen-select select {
		border: 0;
		background: transparent;
		font-weight: 700;
		color: light-dark(#0f172a, var(--night-text));
		padding-right: 4px;
		cursor: pointer;
	}

	.regimen-select select:focus {
		outline: none;
	}

	.badges {
		display: flex;
		gap: 10px;
		align-items: center;
	}

	.summary-pill {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		background: light-dark(#fff7ed, var(--night-amber-tint));
		color: light-dark(#9a3412, var(--night-amber));
		border: 1px solid light-dark(#fed7aa, var(--night-amber-line));
		padding: 8px 12px;
		border-radius: 999px;
		font-weight: 700;
		font-size: 13px;
	}

	.summary-pill.streak.off {
		background: light-dark(#f8fafc, var(--night-inset));
		color: light-dark(#475569, var(--night-muted));
		border-color: light-dark(#e2e8f0, var(--night-line));
	}

	.summary-pill.streak.on {
		background: light-dark(#fff7ed, var(--night-amber-tint));
		color: light-dark(#9a3412, var(--night-amber));
		border-color: light-dark(#fed7aa, var(--night-amber-line));
	}

	.pill-icon {
		font-size: 16px;
	}

	.content {
		padding: 16px 12px;
		max-width: 720px;
		margin: 0 auto;
	}

	.loading {
		color: light-dark(#666, var(--night-muted));
		text-align: center;
	}

	.alert {
		background: light-dark(#fff4e5, var(--night-amber-tint));
		color: light-dark(#9c4a00, var(--night-amber));
		border: 1px solid light-dark(#ffd7a8, var(--night-amber-line));
		border-radius: 8px;
		padding: 10px 12px;
		margin-bottom: 12px;
		font-size: 14px;
	}

	.summary {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 12px;
		margin: 10px 0 14px;
	}

	.summary-card {
		background: light-dark(white, var(--night-surface));
		border-radius: 12px;
		padding: 14px 16px;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
		border: 1px solid light-dark(#eef1f6, var(--night-line));
	}

	.summary-label {
		font-size: 12px;
		font-weight: 700;
		color: light-dark(#6b7280, var(--night-muted));
		text-transform: uppercase;
		letter-spacing: 0.05em;
		margin-bottom: 6px;
	}

	.summary-value {
		font-size: 28px;
		font-weight: 800;
		color: light-dark(#0f172a, var(--night-text));
	}

	.summary-sub {
		margin-top: 4px;
		color: light-dark(#6b7280, var(--night-muted));
		font-size: 13px;
	}

	@media (max-width: 540px) {
		.navbar {
			flex-direction: column;
			gap: 10px;
		}

		.navbar-controls {
			width: 100%;
			justify-content: center;
		}

		.regimen-select {
			width: 100%;
			justify-content: center;
		}

		.navbar h1 {
			font-size: 17px;
		}

		.content {
			padding: 14px 10px;
		}

		.badges {
			gap: 8px;
		}

		.summary-pill {
			padding: 7px 10px;
			font-size: 12px;
		}

		.summary {
			grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		}
	}
</style>
