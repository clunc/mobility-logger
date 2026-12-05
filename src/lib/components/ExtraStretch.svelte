<script lang="ts">
	import type { StretchTemplate } from '$lib/types';

	export let templates: StretchTemplate[];
	export let dayLabel: string;
	export let onLog: (stretch: string, hold: number, seconds: number) => Promise<boolean>;
	let open = false;
	let selectedId = templates[0]?.id ?? '';
	let hold = 1;
	let seconds: number | undefined = templates[0]?.defaultDurationSeconds;
	let saving = false;
	let confirmation = '';
	$: selected = templates.find((stretch) => stretch.id === selectedId);

	function selectStretch(event: Event) {
		selectedId = (event.currentTarget as HTMLSelectElement).value;
		hold = 1;
		seconds = templates.find((stretch) => stretch.id === selectedId)?.defaultDurationSeconds;
	}

	async function save() {
		if (saving || !selected || !seconds || seconds <= 0) return;
		saving = true;
		try {
			const name = selected.name;
			if (await onLog(name, hold, seconds)) {
				confirmation = `Added ${name} to ${dayLabel}.`;
				open = false;
			}
		} finally {
			saving = false;
		}
	}
</script>

<details bind:open>
	<summary>Add extra stretch</summary>
	<form on:submit|preventDefault={save}>
		<label>Stretch
			<select value={selectedId} on:change={selectStretch} required>
				{#each templates as stretch}<option value={stretch.id}>{stretch.name}</option>{/each}
			</select>
		</label>
		{#if selected?.holdLabels?.length}
			<label>Hold
				<select bind:value={hold}>
					{#each selected.holdLabels as label, i}<option value={i + 1}>{label}</option>{/each}
				</select>
			</label>
		{/if}
		<label>Duration (seconds)
			<input type="number" min="1" step="1" required bind:value={seconds} />
		</label>
		<button type="submit" disabled={saving}>Log extra stretch for {dayLabel}</button>
	</form>
</details>
{#if confirmation && !open}<p role="status">{confirmation}</p>{/if}

<style>
	details { background: light-dark(white, var(--night-surface)); border: 1px solid light-dark(#d5deea, var(--night-line)); border-radius: 12px; margin-bottom: 15px; }
	p { color: light-dark(#295840, var(--night-green)); margin: -4px 0 12px; font-size: 14px; }
	summary { padding: 14px 16px; font-weight: 650; color: light-dark(#234879, var(--night-blue)); cursor: pointer; }
	form { display: grid; gap: 12px; padding: 0 16px 16px; }
	label { display: grid; gap: 4px; font-size: 13px; font-weight: 600; }
	select, input, button { font: inherit; padding: 8px; border: 1px solid light-dark(#aebaca, var(--night-control-line)); border-radius: 8px; min-height: 44px; min-width: 0; width: 100%; }
	button { color: light-dark(white, var(--night-ink)); border: 0; background: light-dark(#205daa, var(--night-blue)); font-weight: 650; cursor: pointer; }
</style>
