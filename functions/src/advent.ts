import {WebClient} from '@slack/web-api';
import {FieldValue} from 'firebase-admin/firestore';
import type {CollectionReference, DocumentReference, QueryDocumentSnapshot, QuerySnapshot} from 'firebase-admin/firestore';
import {info as logInfo, error as logError} from 'firebase-functions/logger';
import {defineString} from 'firebase-functions/params';
import {onSchedule} from 'firebase-functions/scheduler';
import type {AdventAnnouncement, Athlon, AthlonWeek, Game, GameRule, Score} from '~/lib/schema.js';
import {getWeekOfGame} from './lib/advent.js';
import {db} from './firebase.js';
import {updateAthlonRankings} from './scores.js';

const SLACK_TOKEN = defineString('SLACK_TOKEN');
const ADVENT_SLACK_CHANNEL = defineString('ADVENT_SLACK_CHANNEL');
const SLACK_USERNAME = 'Advent Calendar Pentacosathlon';
const SLACK_ICON_EMOJI = ':christmas_tree:';
const SITE_ORIGIN = 'https://decathlon.hakatashi.com';

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/** Returns the epoch ms of 0:00 JST of the day containing the given time. */
const getJstMidnight = (millis: number) => Math.floor((millis + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS;

const formatDateTime = (millis: number) => {
	const d = new Date(millis + JST_OFFSET_MS);
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${WEEKDAYS[d.getUTCDay()]}) ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

const formatDuration = (ms: number) => {
	const minutes = Math.round(ms / 60 / 1000);
	return minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60}時間` : `${minutes}分`;
};

type Phase = 'preview' | 'start';

export const buildAnnouncement = (
	{game, rule, athlon, phase}: {game: Game, rule: GameRule, athlon: Athlon, phase: Phase},
	nowMillis: number,
) => {
	const publishAt = game.publishAt?.toMillis() ?? nowMillis;
	const isWeekend = game.kind === 'weekend';
	const week = getWeekOfGame(athlon, game);
	const url = `${SITE_ORIGIN}/athlons/${athlon.id}/${game.slug ?? game.rule.id}`;
	const dayType = isWeekend ? '週末競技' : '平日競技';
	const header = phase === 'preview'
		? `📣 *【予告】第${game.day}日 週末競技: ${rule.name}*(${formatDateTime(publishAt)} 開始)`
		: `🏁 *第${game.day}日 ${dayType}: ${rule.name}* を開始しました!`;
	const lines = [
		header,
		`• 種別: ${dayType}(満点 ${game.maxPoint} 点)`,
		`• 開始時刻: ${formatDateTime(publishAt)}`,
		`• 制限時間: ${typeof game.duration === 'number' ? formatDuration(game.duration) : 'なし'}`,
	];
	if (week) {
		const freezeAt = week.freezeAt.toMillis();
		lines.push(`• ${week.label}の凍結時刻: ${formatDateTime(freezeAt)}`);
		const remaining = freezeAt - nowMillis;
		if (phase === 'start' && remaining > 0 && remaining <= 24 * 60 * 60 * 1000) {
			lines.push(`⚠️ 週の凍結まで ${formatDuration(remaining)}を切っています。凍結後に完了した参加は得点に反映されません。`);
		}
	}
	lines.push(`• 競技ページ: ${url}`);
	return lines.join('\n');
};

type AnnouncementField = 'announcedAt' | 'previewAnnouncedAt';

/** Announcement state is kept in `athlons/{athlonId}/announcements/{gameId}` because game documents are managed by Terraform. */
const claim = (ref: DocumentReference<AdventAnnouncement>, field: AnnouncementField) => db.runTransaction(async (tx) => {
	const snap = await tx.get(ref);
	if (snap.get(field)) {
		return false;
	}
	tx.set(ref, {[field]: FieldValue.serverTimestamp()}, {merge: true});
	return true;
});

/**
 * Posts daily game announcements for advent-calendar athlons.
 * Runs frequently and is idempotent via the `AdventAnnouncement` documents.
 */
export const announceAdventGames = onSchedule({
	schedule: 'every 5 minutes',
	timeZone: 'Asia/Tokyo',
	retryCount: 0,
}, async () => {
	const channels = ADVENT_SLACK_CHANNEL.value().split(',').map((c) => c.trim()).filter((c) => c !== '');
	if (channels.length === 0) {
		logInfo('ADVENT_SLACK_CHANNEL is not set; skipping');
		return;
	}
	const slack = new WebClient(SLACK_TOKEN.value());
	const now = Date.now();

	const athlons = await (db.collection('athlons') as CollectionReference<Athlon>).where('type', '==', 'advent-calendar').get();
	for (const athlonDoc of athlons.docs) {
		const athlon = {...athlonDoc.data(), id: athlonDoc.id};
		if (athlon.startAt.toMillis() > now + DAY_MS || athlon.endAt.toMillis() < now) {
			continue;
		}
		const games = await (db.collection('games') as CollectionReference<Game>).where('athlon', '==', athlonDoc.ref).get();
		for (const gameDoc of games.docs as QueryDocumentSnapshot<Game>[]) {
			const game = gameDoc.data();
			if (!game.publishAt) {
				continue;
			}
			const announcementRef = athlonDoc.ref.collection('announcements').doc(gameDoc.id) as DocumentReference<AdventAnnouncement>;
			const announcement = (await announcementRef.get()).data();
			const publishAtMillis = game.publishAt.toMillis();
			const phases: {phase: Phase, field: AnnouncementField, due: boolean}[] = [
				{phase: 'start', field: 'announcedAt', due: publishAtMillis <= now},
				{phase: 'preview', field: 'previewAnnouncedAt', due: game.kind === 'weekend' && getJstMidnight(publishAtMillis) <= now && now < publishAtMillis},
			];
			for (const {phase, field, due} of phases) {
				if (!due || announcement?.[field]) {
					continue;
				}
				// Do not announce stale games (e.g. when first deployed mid-event) more than a day late.
				if (phase === 'start' && now - publishAtMillis > DAY_MS) {
					continue;
				}
				try {
					const ruleSnap = await (db.doc(game.rule.path) as DocumentReference<GameRule>).get();
					const rule = ruleSnap.data();
					if (!rule || !await claim(announcementRef, field)) {
						continue;
					}
					try {
						const text = buildAnnouncement({game, rule, athlon, phase}, now);
						// Any failure reverts the claim below; channels that already received the message may be re-posted on retry.
						await Promise.all(channels.map((channel) => slack.chat.postMessage({
							channel, text, username: SLACK_USERNAME, icon_emoji: SLACK_ICON_EMOJI, unfurl_links: false,
						})));
						logInfo(`Announced game ${gameDoc.id} (${phase})`);
					} catch (error) {
						await announcementRef.update({[field]: FieldValue.delete()});
						throw error;
					}
				} catch (error) {
					logError(`Failed to announce game ${gameDoc.id} (${phase})`, error);
				}
			}
		}
	}
});

/**
 * Snapshots `games/{gameId}/scores/*` into `games/{gameId}/frozenScores/*`.
 * Documents that already exist in `frozenScores` are never overwritten, so re-running after a partial failure
 * does not pick up scores updated after the freeze time.
 */
export const copyScoresToFrozenScores = async (gameRef: DocumentReference<Game>) => {
	const [scores, frozenScores] = await Promise.all([
		gameRef.collection('scores').get() as Promise<QuerySnapshot<Score>>,
		gameRef.collection('frozenScores').get(),
	]);
	const frozenIds = new Set(frozenScores.docs.map((doc) => doc.id));
	const missing = scores.docs.filter((doc) => !frozenIds.has(doc.id));
	for (let i = 0; i < missing.length; i += 400) {
		const batch = db.batch();
		for (const doc of missing.slice(i, i + 400)) {
			batch.create(gameRef.collection('frozenScores').doc(doc.id), doc.data());
		}
		await batch.commit();
	}
	return missing.length;
};

const markWeekFrozen = (athlonRef: DocumentReference<Athlon>, weekIndex: number) => db.runTransaction(async (transaction) => {
	const athlon = (await transaction.get(athlonRef)).data();
	const weeks = athlon?.weeks;
	if (!weeks) {
		return;
	}
	transaction.update(athlonRef, {weeks: weeks.map((week: AthlonWeek) => (week.index === weekIndex ? {...week, frozen: true} : week))});
});

/**
 * Freezes the weeks of advent-calendar athlons whose `freezeAt` has passed:
 * snapshots the scores of the games of the week into `frozenScores`, recomputes the weekly and overall rankings
 * from the snapshot, and finally sets `athlon.weeks[i].frozen = true`.
 * Idempotent: every step can be re-run, and `frozen` is set last so that a failed run is retried by the next one.
 */
export const freezeAdventWeeks = onSchedule({
	schedule: '0 * * * *',
	timeZone: 'Asia/Tokyo',
	retryCount: 0,
}, async () => {
	const now = Date.now();
	const athlons = await (db.collection('athlons') as CollectionReference<Athlon>).where('type', '==', 'advent-calendar').get();
	for (const athlonDoc of athlons.docs) {
		const athlon = athlonDoc.data();
		const dueWeeks = (athlon.weeks ?? []).filter((week) => week.frozen !== true && week.freezeAt.toMillis() <= now);
		for (const week of dueWeeks) {
			try {
				const games = await (db.collection('games') as CollectionReference<Game>)
					.where('athlon', '==', athlonDoc.ref)
					.where('week', '==', week.index)
					.get();
				for (const gameDoc of games.docs) {
					const copied = await copyScoresToFrozenScores(gameDoc.ref);
					logInfo(`Copied ${copied} scores of game ${gameDoc.id} to frozenScores`);
				}
				// The overall and weekly rankings are recomputed from the snapshot before the week is marked as frozen.
				await updateAthlonRankings(athlonDoc.ref, {weeks: [week.index], extraFrozenWeeks: [week.index]});
				await markWeekFrozen(athlonDoc.ref, week.index);
				logInfo(`Froze week ${week.index} of athlon ${athlonDoc.id}`);
			} catch (error) {
				logError(`Failed to freeze week ${week.index} of athlon ${athlonDoc.id}`, error);
			}
		}
	}
});
