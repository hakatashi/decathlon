import type {TsgbotGamesRelayStageStatus} from '~/lib/schema.js';

/** The result of one participant in one stage, as returned by `getTsgbotGamesRelayStats` */
export interface RelayStatsResult {
	status: TsgbotGamesRelayStageStatus,

	/** Seconds from the stage start to its end plus penalties, before capping at the failure seconds of the stage */
	rawSeconds: number,
}

export interface RelayStatsParticipant {
	userId: string,

	/** Results keyed by the stage index; stages not ended are missing */
	results: Record<string, RelayStatsResult>,
}

export interface RelayStageEntry {
	userId: string,
	status: TsgbotGamesRelayStageStatus,

	/** Seconds counted for the stage (the failure seconds for a failed or skipped stage) */
	seconds: number,

	/** Rank among the users who cleared the stage; null if the user did not clear it. Ties share the rank. */
	rank: number | null,
}

export interface RelayStageStats {

	/** Cleared entries sorted by time, then the failed and the skipped ones */
	entries: RelayStageEntry[],
	participantCount: number,
	clearedCount: number,
}

/** Seconds counted for a result: the clear time with penalties capped at the failure seconds, or the failure seconds */
export const getStatsSeconds = (result: RelayStatsResult, failedSeconds: number) => (
	result.status === 'cleared' ? Math.min(failedSeconds, Math.max(0, result.rawSeconds)) : failedSeconds
);

/**
 * Builds the ranking of every stage. `failedSeconds[i]` is the seconds counted for a failure of stage i.
 * Only the users who cleared a stage are ranked in it.
 */
export const buildRelayStageStats = (failedSeconds: number[], participants: RelayStatsParticipant[]): RelayStageStats[] => (
	failedSeconds.map((failed, index) => {
		const entries: RelayStageEntry[] = [];
		for (const participant of participants) {
			const result = participant.results[String(index)];
			if (result) {
				entries.push({userId: participant.userId, status: result.status, seconds: getStatsSeconds(result, failed), rank: null});
			}
		}
		const cleared = entries.filter((entry) => entry.status === 'cleared').sort((a, b) => a.seconds - b.seconds);
		let previous: RelayStageEntry | null = null;
		for (const [i, entry] of cleared.entries()) {
			entry.rank = previous !== null && previous.seconds === entry.seconds && previous.rank !== null ? previous.rank : i + 1;
			previous = entry;
		}
		const failedEntries = entries.filter((entry) => entry.status === 'failed');
		const skipped = entries.filter((entry) => entry.status === 'skipped');
		return {entries: [...cleared, ...failedEntries, ...skipped], participantCount: entries.length, clearedCount: cleared.length};
	})
);
