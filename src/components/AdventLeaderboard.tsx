import {A} from '@solidjs/router';
import {Link} from '@suid/material';
import {getAuth} from 'firebase/auth';
import {collection, CollectionReference, DocumentReference, getFirestore, orderBy, query} from 'firebase/firestore';
import {floor} from 'remeda';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createMemo, createSignal, For, JSX, onCleanup, Show} from 'solid-js';
import styles from './AdventLeaderboard.module.css';
import Doc from './Doc';
import Username from './Username';
import {deriveWeeklyRanking} from '~/lib/adventRanking';
import type {Athlon, AthlonWeek, Game, GameRule, RankingEntry, ReferenceRecord} from '~/lib/schema';

const DAY = 24 * 60 * 60 * 1000;
const JST_OFFSET = 9 * 60 * 60 * 1000;
const WEEKDAY_LABELS = ['月', '火', '水', '木', '金', '土', '日'];

const pad = (n: number) => n.toString().padStart(2, '0');

const formatMonthDay = (millis: number) => {
	const d = new Date(millis + JST_OFFSET);
	return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

const formatDateTime = (millis: number) => {
	const d = new Date(millis + JST_OFFSET);
	return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

/** Truncates to 2 decimal places (matching the leaderboard) and drops trailing zeros. */
const formatPoint = (point: number) => `${Number(floor(point, 2).toFixed(2))}`;

interface Props {
	athlonId: string,
	athlon: Athlon,
	games: Game[],
	ranking: RankingEntry[],
	referenceRecords: ReferenceRecord[],
	showRawScore: boolean,
}

interface DayColumn {
	game: Game,
	day: number,
	week: number,
	weekend: boolean,
	weekdayLabel: string,
	maxPoint: number,
}

type WeekStatus = 'frozen' | 'running' | 'upcoming';

const GameName = (props: {game: Game}) => {
	const ruleData = useFirestore(props.game.rule as DocumentReference<GameRule>);
	return (
		<Doc data={ruleData}>
			{(rule) => rule.name}
		</Doc>
	);
};

const AdventLeaderboard = (props: Props) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 60 * 1000);
	onCleanup(() => clearInterval(timer));

	// 0 = overall, n = week n
	const [mode, setMode] = createSignal(0);

	const weekDefinitions = createMemo<AthlonWeek[]>(() => {
		const defined = [...(props.athlon.weeks ?? [])].sort((a, b) => a.index - b.index);
		if (defined.length > 0) {
			return defined;
		}
		const indexes = Array.from(new Set(props.games.map((g) => g.week).filter((w): w is number => w !== undefined))).sort((a, b) => a - b);
		return indexes.map((index) => ({index, label: `第${index}週`, startAt: props.athlon.startAt, freezeAt: props.athlon.endAt}));
	});

	// Subscriptions must be created synchronously. The weeks are known once the athlon document is loaded.
	const weeklyData = (props.athlon.weeks ?? []).map((week) => ({
		index: week.index,
		data: useFirestore(
			query(
				collection(db, 'athlons', props.athlonId, 'weeklyRankings', String(week.index), 'rankings') as CollectionReference<RankingEntry>,
				orderBy('rank'),
			),
		),
	}));

	const startOfDay = () => Math.floor((props.athlon.startAt.toMillis() + JST_OFFSET) / DAY) * DAY;
	const todayDay = () => Math.floor((now() + JST_OFFSET - startOfDay()) / DAY) + 1;

	const columns = createMemo<DayColumn[]>(() => props.games
		.filter((game) => game.day !== undefined)
		.map((game) => {
			const day = game.day ?? 1;
			const weekdayIndex = (new Date(startOfDay() + (day - 1) * DAY).getUTCDay() + 6) % 7;
			return {
				game,
				day,
				week: game.week ?? 0,
				weekend: game.kind ? game.kind === 'weekend' : weekdayIndex >= 5,
				weekdayLabel: WEEKDAY_LABELS[weekdayIndex],
				maxPoint: game.maxPoint * (game.weight ?? 1),
			};
		})
		.sort((a, b) => a.day - b.day));

	const columnsOfWeek = (week: number) => columns().filter((c) => c.week === week);

	const isStarted = (column: DayColumn) => {
		const publishAt = column.game.publishAt?.toMillis();
		return publishAt === undefined ? column.day <= todayDay() : publishAt <= now();
	};

	const weekStatus = (week: AthlonWeek): WeekStatus => {
		if (week.frozen === true) {
			return 'frozen';
		}
		return week.startAt.toMillis() <= now() ? 'running' : 'upcoming';
	};

	const statusLabel = (status: WeekStatus) => ({frozen: '凍結済', running: '集計中', upcoming: '開催前'})[status];

	const weekRange = (week: AthlonWeek) => {
		const days = columnsOfWeek(week.index).map((c) => c.day);
		return days.length === 0 ? '' : ` (12/${Math.min(...days)}–${Math.max(...days)})`;
	};

	const weekRanking = (week: number) => {
		const stored = weeklyData.find((w) => w.index === week)?.data.data ?? [];
		// Reference records may be written to the weekly ranking on their own, so they do not tell whether the week has been aggregated.
		return stored.some((entry) => !entry.referenceRecordId) ? stored : deriveWeeklyRanking(props.ranking, props.games, week);
	};

	const currentColumns = createMemo(() => (mode() === 0 ? columns() : columnsOfWeek(mode())));
	const currentWeeks = createMemo(() => (mode() === 0 ? weekDefinitions() : weekDefinitions().filter((w) => w.index === mode())));

	const rows = createMemo(() => {
		const entries = mode() === 0 ? props.ranking : weekRanking(mode());
		return [...entries].sort((a, b) => b.point - a.point);
	});

	const refName = (entry: RankingEntry) => (
		props.referenceRecords.find((r) => r.id === entry.referenceRecordId)?.name ?? entry.referenceRecordId ?? ''
	);

	const isMe = (entry: RankingEntry) => !entry.referenceRecordId && authState.data?.uid === entry.userId;
	const myEntry = createMemo(() => rows().find((entry) => isMe(entry)));

	const gameOf = (entry: RankingEntry, column: DayColumn) => entry.games.find((g) => g.gameId === column.game.id);

	const dayPoint = (entry: RankingEntry, column: DayColumn) => {
		const game = gameOf(entry, column);
		return game?.hasScore ? game.point * (column.game.weight ?? 1) : null;
	};

	const dayLabel = (entry: RankingEntry, column: DayColumn) => {
		const game = gameOf(entry, column);
		if (!game?.hasScore) {
			return isStarted(column) ? '–' : '';
		}
		if (game.isAuthor) {
			return '作問';
		}
		// Rounded to an integer so that it fits in the narrow day cell.
		return `${props.showRawScore ? game.rawScore : Math.round(dayPoint(entry, column) ?? 0)}`;
	};

	const heatColor = (entry: RankingEntry, column: DayColumn, [base, scale] = [0.06, 0.5]) => {
		const point = dayPoint(entry, column);
		if (point === null) {
			return isStarted(column) ? '#fff' : '#fafafa';
		}
		const ratio = column.maxPoint > 0 ? Math.min(1, point / column.maxPoint) : 0;
		return `rgba(25, 118, 210, ${(base + scale * ratio).toFixed(2)})`;
	};

	const isDayTop = (entry: RankingEntry, column: DayColumn) => {
		if (entry.referenceRecordId) {
			return false;
		}
		const game = gameOf(entry, column);
		return game !== undefined && game.hasScore && !game.isAuthor && game.rank === 0 && game.point > 0;
	};

	const weekSum = (entry: RankingEntry, week: number) => {
		if (mode() === week) {
			return entry.point;
		}
		return columnsOfWeek(week).reduce((sum, column) => sum + (dayPoint(entry, column) ?? 0), 0);
	};

	const participants = (column: DayColumn) => props.ranking.filter((entry) => {
		if (entry.referenceRecordId) {
			return false;
		}
		const game = gameOf(entry, column);
		return game !== undefined && game.hasScore && !game.isAuthor && game.point > 0;
	}).length;

	const realCount = createMemo(() => rows().filter((entry) => !entry.referenceRecordId).length);

	const champion = (week: AthlonWeek) => {
		const entries = weekRanking(week.index).filter((entry) => !entry.referenceRecordId && entry.point > 0);
		const topPoint = Math.max(0, ...entries.map((entry) => entry.point));
		const tops = entries.filter((entry) => entry.point === topPoint);
		return {tops, point: topPoint};
	};

	const noteOf = (): string => {
		if (mode() === 0) {
			return `全${columns().length}競技の累計です。凍結済みの週は確定、集計中の週はリアルタイムに更新されます。`;
		}
		const week = weekDefinitions().find((w) => w.index === mode());
		if (!week) {
			return '';
		}
		switch (weekStatus(week)) {
			case 'frozen':
				return `${week.label}は ${formatDateTime(week.freezeAt.toMillis())} に凍結されました。以降の参加は反映されません。`;
			case 'running':
				return `${week.label}は ${formatDateTime(week.freezeAt.toMillis())} に凍結されます。それまでの参加が反映されます。`;
			default:
				return `${week.label}は ${formatMonthDay(week.startAt.toMillis())} に公開されます。`;
		}
	};

	const sizes = () => (mode() === 0
		? {day: 30, weekSum: 58}
		: {day: 78, weekSum: 96});
	const RANK_WIDTH = 52;
	const USER_WIDTH = 190;
	const TOTAL_WIDTH = 84;

	const tableWidth = () => RANK_WIDTH + USER_WIDTH + TOTAL_WIDTH + currentColumns().length * sizes().day + currentWeeks().length * sizes().weekSum;

	const headClass = (column: DayColumn) => {
		const classes = [styles.col, styles.headCell];
		if (column.weekend) {
			classes.push(styles.headCellWeekend);
		} else if (column.day === todayDay()) {
			classes.push(styles.headCellToday);
		} else if (!isStarted(column)) {
			classes.push(styles.headCellFuture);
		}
		return classes.join(' ');
	};

	const rowClass = (entry: RankingEntry) => {
		const classes = [styles.line, styles.row];
		if (entry.referenceRecordId) {
			classes.push(styles.rowRef);
		} else if (isMe(entry)) {
			classes.push(styles.rowMe);
		}
		return classes.join(' ');
	};

	const userName = (entry: RankingEntry): JSX.Element => (
		<Show
			when={entry.referenceRecordId}
			fallback={<Username userId={entry.userId} noIcon/>}
		>
			<Link
				component={A}
				href={`/athlons/${props.athlonId}/referenceRecords/${entry.referenceRecordId}`}
				underline="hover"
				color="inherit"
			>
				{refName(entry)}
			</Link>
			<span class={styles.refChip}>参考</span>
		</Show>
	);

	const rowBackground = (entry: RankingEntry) => {
		if (entry.referenceRecordId) {
			return '#f5f5f5';
		}
		return isMe(entry) ? '#e3f2fd' : '#fff';
	};

	const rankLabel = (entry: RankingEntry) => (entry.referenceRecordId ? '—' : `${entry.rank + 1}`);

	const renderDayCells = (entry: RankingEntry, week: AthlonWeek) => (
		<>
			<For each={columnsOfWeek(week.index)}>
				{(column) => (
					<div
						class={`${styles.col} ${styles.cell} ${styles.cellDay} ${isDayTop(entry, column) ? styles.cellTop : ''}`}
						style={{width: `${sizes().day}px`, background: heatColor(entry, column)}}
					>
						{dayLabel(entry, column)}
					</div>
				)}
			</For>
			<div class={`${styles.col} ${styles.cell} ${styles.cellWeekSum}`} style={{width: `${sizes().weekSum}px`}}>
				{weekStatus(week) === 'upcoming' ? '' : formatPoint(weekSum(entry, week.index))}
			</div>
		</>
	);

	const statusOfWeekTab = (week: AthlonWeek) => statusLabel(weekStatus(week));

	const mobileValue = (entry: RankingEntry) => (mode() === 0 ? entry.point : weekSum(entry, mode()));

	const squareWidth = (column: DayColumn) => {
		if (mode() === 0) {
			return column.weekend ? 12 : 7;
		}
		return column.weekend ? 38 : 26;
	};

	const tabEntries = createMemo(() => [
		{value: 0, label: '総合ランキング', mobileLabel: '総合', sub: `12/1–12/${columns().length}`, mobileSub: `全${columns().length}競技`},
		...weekDefinitions().map((week) => ({
			value: week.index,
			label: week.label,
			mobileLabel: week.label,
			sub: statusOfWeekTab(week),
			mobileSub: statusOfWeekTab(week),
		})),
	]);

	const championLabel = (week: AthlonWeek) => {
		const status = weekStatus(week);
		if (status === 'frozen') {
			return '王者 (確定)';
		}
		return status === 'running' ? '暫定首位' : '王者';
	};

	const starColor = (status: WeekStatus) => ({frozen: '#e53935', running: '#ffcc80', upcoming: '#cfd8dc'})[status];

	const renderChampionName = (week: AthlonWeek): JSX.Element => {
		const {tops} = champion(week);
		return (
			<Show when={weekStatus(week) !== 'upcoming' && tops.length > 0} fallback="—">
				<Username userId={tops[0]?.userId ?? ''} noIcon/>
				<Show when={tops.length > 1}>
					<span> ほか{tops.length - 1}名</span>
				</Show>
			</Show>
		);
	};

	const champions = () => weekDefinitions().map((week) => {
		const status = weekStatus(week);
		return {week, status};
	});

	return (
		<>
			<div class={styles.desktop}>
				<div class={styles.champs}>
					<For each={champions()}>
						{({week, status}) => (
							<button
								type="button"
								class={`${styles.champ} ${mode() === week.index ? styles.champActive : ''}`}
								onClick={() => setMode(week.index)}
							>
								<svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill={starColor(status)}>
									<path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z"/>
								</svg>
								<span class={styles.champText}>
									<span class={styles.champLabel}>{week.label} {championLabel(week)}</span>
									<span class={styles.champName}>{renderChampionName(week)}</span>
									<span class={styles.champPoint}>
										{status === 'upcoming'
											? '開催前'
											: `${formatPoint(champion(week).point)}点 · ${formatDateTime(week.freezeAt.toMillis())} 凍結${status === 'frozen' ? '済' : ''}`}
									</span>
								</span>
							</button>
						)}
					</For>
				</div>

				<div class={styles.tabBar}>
					<div class={styles.tabs}>
						<For each={tabEntries()}>
							{(tab) => (
								<button
									type="button"
									class={`${styles.tab} ${mode() === tab.value ? styles.tabActive : ''}`}
									onClick={() => setMode(tab.value)}
								>
									{tab.label}
									<span class={styles.tabSub}>{tab.sub}</span>
								</button>
							)}
						</For>
					</div>
					<span class={styles.note}>{noteOf()}</span>
				</div>

				<div class={styles.scroll}>
					<div class={styles.table} style={{'min-width': `${tableWidth()}px`}}>
						<div class={styles.line} style={{background: '#fff'}}>
							<div style={{width: `${RANK_WIDTH + USER_WIDTH}px`, flex: 'none'}}/>
							<For each={currentWeeks()}>
								{(week) => (
									<div
										class={styles.weekHead}
										style={{
											width: `${columnsOfWeek(week.index).length * sizes().day + sizes().weekSum}px`,
											background: week.index % 2 === 1 ? '#eceff1' : '#e3f2fd',
										}}
									>
										{week.label}{weekRange(week)}
									</div>
								)}
							</For>
						</div>
						<div class={`${styles.line} ${styles.headLine}`}>
							<div class={`${styles.col} ${styles.headCell} ${styles.headLeft}`} style={{width: `${RANK_WIDTH}px`, 'padding-left': '16px'}}>#</div>
							<div class={`${styles.col} ${styles.headCell} ${styles.headLeft}`} style={{width: `${USER_WIDTH}px`, 'padding-left': '8px'}}>User</div>
							<For each={currentWeeks()}>
								{(week) => (
									<>
										<For each={columnsOfWeek(week.index)}>
											{(column) => (
												<div class={headClass(column)} style={{width: `${sizes().day}px`}}>
													{mode() === 0 ? column.day : `12/${column.day}`}
													<span class={styles.headSub}>
														{mode() === 0 ? column.weekdayLabel : <GameName game={column.game}/>}
													</span>
												</div>
											)}
										</For>
										<div class={`${styles.col} ${styles.headCell} ${styles.headWeekSum}`} style={{width: `${sizes().weekSum}px`}}>
											<span>週計</span>
											<span class={styles.headSub}>W{week.index}</span>
										</div>
									</>
								)}
							</For>
							<div class={`${styles.col} ${styles.headCell} ${styles.headTotal}`} style={{width: `${TOTAL_WIDTH}px`}}>
								{mode() === 0 ? '総合' : '週計'}
								<span class={styles.headSub}>Point</span>
							</div>
						</div>
						<For each={rows()}>
							{(entry) => (
								<div class={rowClass(entry)}>
									<div class={`${styles.cell} ${styles.cellRank}`} style={{width: `${RANK_WIDTH}px`, flex: 'none'}}>
										{rankLabel(entry)}
									</div>
									<div
										class={`${styles.cell} ${styles.cellUser} ${isMe(entry) ? styles.cellUserMe : ''}`}
										style={{width: `${USER_WIDTH}px`, flex: 'none'}}
									>
										{userName(entry)}
									</div>
									<For each={currentWeeks()}>
										{(week) => renderDayCells(entry, week)}
									</For>
									<div class={`${styles.col} ${styles.cell} ${styles.cellTotal}`} style={{width: `${TOTAL_WIDTH}px`}}>
										{formatPoint(entry.point)}
									</div>
								</div>
							)}
						</For>
						<div class={`${styles.line} ${styles.foot}`}>
							<div class={`${styles.footCell} ${styles.footLabel}`} style={{width: `${RANK_WIDTH + USER_WIDTH}px`}}>
								参加者数
							</div>
							<For each={currentWeeks()}>
								{(week) => (
									<>
										<For each={columnsOfWeek(week.index)}>
											{(column) => (
												<div class={`${styles.col} ${styles.footCell}`} style={{width: `${sizes().day}px`}}>
													{isStarted(column) ? participants(column) : ''}
												</div>
											)}
										</For>
										<div class={`${styles.col} ${styles.footCell}`} style={{width: `${sizes().weekSum}px`}}/>
									</>
								)}
							</For>
							<div class={`${styles.col} ${styles.footCell}`} style={{width: `${TOTAL_WIDTH}px`, 'text-align': 'right', 'padding-right': '12px'}}>
								{realCount()}
							</div>
						</div>
					</div>
				</div>
				<div class={styles.legend}>
					<span class={styles.legendItem}><span class={styles.legendGradient}/>得点の割合 (満点比)</span>
					<span class={styles.legendItem}><span class={styles.legendTop}/>その日のトップ</span>
					<span class={styles.legendItem}><span class={styles.legendWeekend}/>週末競技</span>
				</div>
			</div>

			<div class={styles.mobile}>
				<div class={styles.mTabs}>
					<For each={tabEntries()}>
						{(tab) => (
							<button
								type="button"
								class={`${styles.mTab} ${mode() === tab.value ? styles.mTabActive : ''}`}
								onClick={() => setMode(tab.value)}
							>
								{tab.mobileLabel}
								<span class={styles.mTabSub}>{tab.mobileSub}</span>
							</button>
						)}
					</For>
				</div>
				<Show when={mode() === 0 ? undefined : weekDefinitions().find((w) => w.index === mode())} keyed>
					{(week) => (
						<div class={styles.mChamp}>
							<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill={starColor(weekStatus(week))}>
								<path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z"/>
							</svg>
							<div>
								<div class={styles.champLabel}>{week.label} {championLabel(week)}</div>
								<div class={styles.champName}>
									{renderChampionName(week)}
									<Show when={weekStatus(week) !== 'upcoming'}>
										{' '}<small>{formatPoint(champion(week).point)}点</small>
									</Show>
								</div>
							</div>
						</div>
					)}
				</Show>
				<div class={styles.mNote} style={{padding: '0 16px'}}>{noteOf()}</div>
				<For each={rows()}>
					{(entry) => (
						<div class={styles.mRow} style={{background: rowBackground(entry)}}>
							<div class={styles.mRowTop}>
								<span class={styles.mRank}>{rankLabel(entry)}</span>
								<span class={styles.mName} style={{'font-weight': isMe(entry) ? 700 : 400}}>{userName(entry)}</span>
								<span class={styles.mScore}>{formatPoint(mobileValue(entry))}<span class={styles.mUnit}> pt</span></span>
							</div>
							<div class={styles.mCells}>
								<For each={currentWeeks()}>
									{(week) => (
										<span class={styles.mGroup}>
											<For each={columnsOfWeek(week.index)}>
												{(column) => (
													<span
														class={`${styles.mSquare} ${column.weekend ? styles.mSquareWeekend : ''}`}
														style={{
															width: `${squareWidth(column)}px`,
															background: dayPoint(entry, column) === null ? '#f0f0f0' : heatColor(entry, column, [0.08, 0.55]),
														}}
													/>
												)}
											</For>
										</span>
									)}
								</For>
							</div>
						</div>
					)}
				</For>
				<div class={styles.mLegend}>■ 得点 (濃いほど満点に近い) / 幅広・黒枠 = 週末競技 / 薄灰 = 未開催・未参加。</div>
				<Show when={myEntry()} keyed>
					{(entry) => (
						<div class={styles.mMe}>
							<span class={styles.mRank} style={{color: '#0d47a1'}}>{rankLabel(entry)}</span>
							<span class={styles.mName} style={{'font-weight': 700, color: '#0d47a1'}}>あなた</span>
							<span class={styles.mScore} style={{color: '#0d47a1'}}>{formatPoint(mobileValue(entry))}<span class={styles.mUnit}> pt</span></span>
						</div>
					)}
				</Show>
			</div>
		</>
	);
};

export default AdventLeaderboard;
