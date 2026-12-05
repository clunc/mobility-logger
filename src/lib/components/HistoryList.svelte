<script lang="ts">
	import type { HistoryEntry } from '$lib/types';
	import { formatTimestamp } from '$lib/stretch';

	export let dayLabel: string;
	export let onUndoExtra: (entry: HistoryEntry) => void;
	export let entries: HistoryEntry[] = [];
	export let holdLabelsMap: Record<string, string[] | undefined> = {};

	const formatEntryLabel = (entry: HistoryEntry) => {
		const labels = holdLabelsMap[entry.stretch];
		const label = labels?.[entry.holdNumber - 1];
		return label ? `${entry.stretch} - ${label}` : entry.stretch;
	};
</script>

{#if entries.length > 0}
	<section class="history-section">
		<div class="history-title">Stretches · {dayLabel}</div>
		{#each entries as entry}
			<article class="history-card">
				<div class="history-header">
					<span class="history-exercise">{formatEntryLabel(entry)}</span>
					<span class="history-date">{entry.recordedAt && entry.recordedAt !== entry.timestamp ? 'Credited ' : ''}{formatTimestamp(entry.timestamp)}</span>
				</div>
				<div class="history-set">{entry.isExtra ? 'Extra hold' : 'Hold'} · {entry.durationSeconds} seconds</div>
				{#if entry.recordedAt && entry.recordedAt !== entry.timestamp}
					<div class="history-set">Entered {formatTimestamp(entry.recordedAt)}</div>
				{/if}
				{#if entry.isExtra}
					<button class="undo" type="button" on:click={() => onUndoExtra(entry)}>Undo extra hold</button>
				{/if}
			</article>
		{/each}
	</section>
{/if}

<style>
	.history-section {
		margin-top: 30px;
	}

	.history-title {
		font-size: 18px;
		font-weight: 600;
		margin-bottom: 15px;
		color: light-dark(#333, var(--night-text));
	}

	.history-card {
		background: light-dark(white, var(--night-surface));
		border-radius: 12px;
		margin-bottom: 10px;
		padding: 15px 16px;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
	}

	.history-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		margin-bottom: 10px;
	}

	.history-exercise {
		font-weight: 600;
		color: light-dark(#333, var(--night-text));
	}

	.history-date {
		font-size: 13px;
		color: light-dark(#626c78, var(--night-muted));
	}

	.history-set {
		font-size: 14px;
		color: light-dark(#666, var(--night-muted));
		padding: 4px 0;
	}

	.undo { padding: 8px 0; background: none; border: 0; color: light-dark(#174e97, var(--night-blue)); font: inherit; cursor: pointer; }

	@media (max-width: 540px) {
		.history-header {
			flex-direction: column;
			align-items: flex-start;
		}

		.history-date {
			font-size: 12px;
		}
	}
</style>
