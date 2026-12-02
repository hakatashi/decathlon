import {A} from '@solidjs/router';
import {ExpandMore} from '@suid/icons-material';
import {Button, Typography} from '@suid/material';
import {getAuth} from 'firebase/auth';
import {collection, CollectionReference, doc, DocumentReference, getFirestore, orderBy, query, where} from 'firebase/firestore';
import {floor} from 'remeda';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, JSX, Match, onCleanup, onMount, Show, Switch} from 'solid-js';
import styles from './AdventCalendar.module.css';
import Doc from './Doc';
import Username from './Username';
import {getAdventWeekStatus, getWeekChampions} from '~/../lib/advent';
import type {AdventWeekStatus} from '~/../lib/advent';
import {getGamePath} from '~/lib/const';
import type {Athlon, AthlonWeek, Game, GameRule, RankingEntry, Score, UseFireStoreReturn} from '~/lib/schema';

const JST_OFFSET = 9 * 60 * 60 * 1000;
const WEEKDAY_LABELS = ['月', '火', '水', '木', '金', '土', '日'];

/** Returns the JST calendar date (as a UTC-based Date) for the given epoch milliseconds. */
const toJstDate = (millis: number) => new Date(millis + JST_OFFSET);

/** Truncates to 2 decimal places (matching the leaderboard) and drops trailing zeros. */
const formatPoint = (point: number) => `${Number(floor(point, 2).toFixed(2))}`;

const pad = (n: number) => n.toString().padStart(2, '0');

const formatMonthDay = (millis: number) => {
	const d = toJstDate(millis);
	return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

const formatTime = (millis: number) => {
	const d = toJstDate(millis);
	return `${d.getUTCHours()}:${pad(d.getUTCMinutes())}`;
};

const formatFreezeTime = (millis: number) => {
	const d = toJstDate(millis);
	return `${formatMonthDay(millis)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

const WEEK_STATUS_LABELS: Record<AdventWeekStatus, string> = {frozen: '凍結済', running: '集計中', upcoming: '開催前'};

interface Props {
	athlonId: string,
	athlon: Athlon,
	games: Game[],
}

/**
 * - `locked`: not published yet
 * - `done`: has a score counted in the ranking
 * - `closed`: no counted score and the week is frozen
 * - `today`, `late`, `open`: can still be joined in time; the day of the game is today, past or yet to come
 */
type CellState = 'locked' | 'done' | 'closed' | 'today' | 'late' | 'open';

interface DayCell {
	game: Game,
	date: number,
	weekdayIndex: number,
	weekend: boolean,
	points: number,
}

const GameName = (props: {game: Game}) => {
	const ruleData = useFirestore(props.game.rule as DocumentReference<GameRule>);
	return (
		<Doc data={ruleData}>
			{(rule) => rule.name}
		</Doc>
	);
};

/**
 * Status of a game of a frozen week without a counted score. A live score can then only come from a participation
 * after the freeze, which must not be shown as "not participated".
 */
const ClosedStatus = (props: {gameId: string, userId: string, compact?: boolean}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const scoreData = useFirestore(doc(db, 'games', props.gameId, 'scores', props.userId) as DocumentReference<Score>);
	return (
		<Show when={!scoreData.loading}>
			<Show when={scoreData.data} fallback={props.compact ? '未参加' : '未参加 · 受付終了'}>
				{props.compact ? '得点対象外' : '参加済 · 得点対象外'}
			</Show>
		</Show>
	);
};

const WeekChampion = (props: {athlonId: string, week: number}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const rankingData = useFirestore(
		query(
			collection(db, 'athlons', props.athlonId, 'weeklyRankings', String(props.week), 'rankings') as CollectionReference<RankingEntry>,
			orderBy('rank'),
		),
	);
	const champions = createMemo(() => getWeekChampions(rankingData.data ?? []));

	return (
		<Show when={champions().tops[0]?.userId} keyed>
			{(userId) => (
				<div class={styles.champion}>
					<svg role="img" aria-label="週間チャンピオン" class={styles.championStar} width="14" height="14" viewBox="0 0 24 24">
						<path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z"/>
					</svg>
					<div class={styles.championText}>
						<Username userId={userId} noIcon/>
						<Show when={champions().tops.length > 1}>
							<div>ほか{champions().tops.length - 1}名</div>
						</Show>
						<div>{formatPoint(champions().point)}点</div>
					</div>
				</div>
			)}
		</Show>
	);
};

const AdventCalendar = (props: Props) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));
	const [now, setNow] = createSignal(Date.now());
	const [openWeeks, setOpenWeeks] = createSignal<Record<number, boolean | undefined>>({});

	onMount(() => {
		const timer = setInterval(() => setNow(Date.now()), 60 * 1000);
		onCleanup(() => clearInterval(timer));
	});

	const userId = () => authState.data?.uid;
	const [myRankingData, setMyRankingData] = createSignal<UseFireStoreReturn<RankingEntry[] | null | undefined> | null>(null);
	createEffect(() => {
		const uid = userId();
		if (uid) {
			setMyRankingData(useFirestore(
				query(
					collection(db, 'athlons', props.athlonId, 'rankings') as CollectionReference<RankingEntry>,
					where('userId', '==', uid),
				),
			));
		}
	});

	const getMyPoint = (game: Game) => {
		if (!userId()) {
			return null;
		}
		const score = myRankingData()?.data?.[0]?.games.find((g) => g.gameId === game.id);
		return score?.hasScore ? score.point * (game.weight ?? 1) : null;
	};

	const isMyRankingLoading = () => authState.loading || (userId() !== undefined && myRankingData()?.loading !== false);

	const startDate = () => Math.floor((props.athlon.startAt.toMillis() + JST_OFFSET) / (24 * 60 * 60 * 1000)) * (24 * 60 * 60 * 1000);

	const cells = createMemo(() => props.games.filter((g) => g.day !== undefined).map((game): DayCell => {
		const date = startDate() + ((game.day ?? 1) - 1) * 24 * 60 * 60 * 1000;
		const weekdayIndex = (new Date(date).getUTCDay() + 6) % 7;
		return {
			game,
			date,
			weekdayIndex,
			weekend: game.kind ? game.kind === 'weekend' : weekdayIndex >= 5,
			points: Number(floor(game.maxPoint * (game.weight ?? 1), 2).toFixed(2)),
		};
	}));

	const weeks = createMemo(() => {
		const indexes = Array.from(new Set(cells().map((c) => c.game.week ?? 0))).sort((a, b) => a - b);
		return indexes.map((index) => {
			const definition = props.athlon.weeks?.find((w) => w.index === index);
			const weekCells = cells().filter((c) => (c.game.week ?? 0) === index);
			const days = weekCells.map((c) => c.game.day ?? 0);
			return {
				index,
				definition,
				label: definition?.label ?? `第${index}週`,
				cells: weekCells,
				from: weekCells[0]?.date ?? 0,
				to: weekCells[weekCells.length - 1]?.date ?? 0,
				fromDay: Math.min(...days),
				toDay: Math.max(...days),
			};
		});
	});

	const todayDay = () => Math.floor((toJstDate(now()).getTime() - startDate()) / (24 * 60 * 60 * 1000)) + 1;
	const todayCell = () => cells().find((c) => c.game.day === todayDay());

	const isPublished = (cell: DayCell) => !cell.game.publishAt || cell.game.publishAt.toMillis() <= now();

	const weekStatus = (definition: AthlonWeek | undefined) => (definition ? getAdventWeekStatus(definition, now()) : null);

	const cellState = (cell: DayCell): CellState => {
		if (!isPublished(cell)) {
			return 'locked';
		}
		if (getMyPoint(cell.game) !== null) {
			return 'done';
		}
		if (weekStatus(props.athlon.weeks?.find((w) => w.index === cell.game.week)) === 'frozen') {
			return 'closed';
		}
		const day = cell.game.day ?? 0;
		if (day === todayDay()) {
			return 'today';
		}
		return day < todayDay() ? 'late' : 'open';
	};

	/** The points of the user in the week out of the maximum of the games published so far. */
	const weekSummary = (week: {definition?: AthlonWeek, cells: DayCell[]}) => {
		if (!userId() || isMyRankingLoading() || weekStatus(week.definition) === 'upcoming') {
			return '—';
		}
		const point = week.cells.reduce((total, cell) => total + (getMyPoint(cell.game) ?? 0), 0);
		const maxPoint = week.cells.filter(isPublished).reduce((total, cell) => total + cell.points, 0);
		return `あなた ${formatPoint(point)} / ${formatPoint(maxPoint)}`;
	};

	const publishLabel = (cell: DayCell) => {
		const publishAt = cell.game.publishAt?.toMillis();
		if (publishAt === undefined) {
			return '';
		}
		return `${formatMonthDay(publishAt)} ${formatTime(publishAt)} ${cell.weekend ? '開始' : '公開'}`;
	};

	const startLabel = (cell: DayCell) => {
		const publishAt = cell.game.publishAt?.toMillis();
		return publishAt === undefined ? '' : `${formatTime(publishAt)} 開始`;
	};

	const whenLabel = (cell: DayCell) => {
		const publishAt = cell.game.publishAt?.toMillis();
		if (publishAt === undefined) {
			return '';
		}
		return cell.weekend ? startLabel(cell) : `${formatTime(publishAt)} 公開`;
	};

	const isWeekOpen = (index: number, from: number, to: number) => {
		const explicit = openWeeks()[index];
		if (explicit !== undefined) {
			return explicit;
		}
		const today = toJstDate(now()).getTime();
		return today >= from && today < to + 24 * 60 * 60 * 1000;
	};

	const cellClass = (cell: DayCell) => {
		const classes = [styles.cell];
		if (cell.weekend) {
			classes.push(styles.cellWeekend);
		}
		if (!isPublished(cell)) {
			classes.push(styles.cellLocked);
		}
		if (cell.game.day === todayDay()) {
			classes.push(styles.cellToday);
		}
		return classes.join(' ');
	};

	const rowClass = (cell: DayCell) => {
		const classes = [styles.row];
		if (cell.weekend) {
			classes.push(styles.rowWeekend);
		} else if (cell.game.day === todayDay()) {
			classes.push(styles.rowToday);
		} else if (!isPublished(cell)) {
			classes.push(styles.rowLocked);
		}
		return classes.join(' ');
	};

	const renderClosed = (cell: DayCell, compact: boolean): JSX.Element => (
		<Show when={!isMyRankingLoading()}>
			<Show when={userId()} fallback={compact ? '受付終了' : '未参加 · 受付終了'} keyed>
				{(uid) => <ClosedStatus gameId={cell.game.id} userId={uid} compact={compact}/>}
			</Show>
		</Show>
	);

	const renderCellStatus = (cell: DayCell): JSX.Element => (
		<Switch fallback={<div class={styles.cellButton}>参加する</div>}>
			<Match when={cellState(cell) === 'locked'}>
				<div class={styles.cellSub}>{publishLabel(cell)}</div>
			</Match>
			<Match when={cellState(cell) === 'done'}>
				<div class={styles.cellDone}>
					参加済 <span>{formatPoint(getMyPoint(cell.game) ?? 0)} / {cell.points}</span>
				</div>
			</Match>
			<Match when={cellState(cell) === 'closed'}>
				<div class={styles.cellSub}>{renderClosed(cell, false)}</div>
			</Match>
		</Switch>
	);

	const renderRowStatus = (cell: DayCell): JSX.Element => (
		<Switch fallback={<div class={styles.rowAction}>参加する</div>}>
			<Match when={cellState(cell) === 'locked'}>
				<span>開催前</span>
			</Match>
			<Match when={cellState(cell) === 'done'}>
				<div class={styles.rowDone}>{formatPoint(getMyPoint(cell.game) ?? 0)}<span class={styles.cellSub}> /{cell.points}</span></div>
			</Match>
			<Match when={cellState(cell) === 'closed'}>
				<div class={styles.cellSub}>{renderClosed(cell, true)}</div>
			</Match>
			<Match when={cellState(cell) === 'late'}>
				<div class={styles.rowLate}>あとから参加</div>
			</Match>
		</Switch>
	);

	return (
		<>
			<Show when={todayCell()} keyed>
				{(cell) => (
					<div class={styles.todayBox}>
						<div class={styles.todayLabel}>
							TODAY
							<div class={styles.todayDate}>{formatMonthDay(now())}</div>
						</div>
						<div class={styles.todayName}><GameName game={cell.game}/></div>
						<Show when={isPublished(cell)}>
							<Button variant="contained" component={A} href={getGamePath(props.athlonId, cell.game)}>
								参加する
							</Button>
						</Show>
					</div>
				)}
			</Show>

			<Typography
				component="h2"
				textAlign="center"
				letterSpacing={30}
				fontSize={20}
				fontWeight="bold"
				mt={5}
				mb={2}
				paddingInlineStart={5}
			>
				競技一覧
			</Typography>

			<div class={styles.desktop}>
				<div class={styles.headRow}>
					<div/>
					<For each={WEEKDAY_LABELS}>
						{(label, i) => (
							<div class={`${styles.dayHead} ${i() >= 5 ? styles.dayHeadWeekend : ''}`}>{label}</div>
						)}
					</For>
				</div>
				<div class={styles.weekRows}>
					<For each={weeks()}>
						{(week) => (
							<div class={styles.weekRow}>
								<div class={styles.weekLabel}>
									<div class={styles.weekName}>{week.label}</div>
									{/* The weekly ranking is final only once the freezing function has set `frozen` */}
									<Show when={week.definition?.frozen === true}>
										<WeekChampion athlonId={props.athlonId} week={week.index}/>
									</Show>
									<A class={styles.weekLink} href="./leaderboard">ランキング →</A>
								</div>
								<For each={WEEKDAY_LABELS}>
									{(_, wd) => {
										const cell = () => week.cells.find((c) => c.weekdayIndex === wd());
										return (
											<Show when={cell()} fallback={<div class={styles.blankCell}/>} keyed>
												{(c) => (
													<A class={cellClass(c)} href={getGamePath(props.athlonId, c.game)}>
														<div class={styles.cellHead}>
															<span class={styles.cellDay}>{new Date(c.date).getUTCDate()}</span>
															<Show when={c.game.day === todayDay()}>
																<span class={styles.todayChip}>今日</span>
															</Show>
															<span class={styles.cellPoints}>{c.points}点</span>
														</div>
														<div class={styles.cellName}><GameName game={c.game}/></div>
														<Show when={c.weekend ? c.game.publishAt : null}>
															<div class={styles.cellSub}>{startLabel(c)}</div>
														</Show>
														{renderCellStatus(c)}
													</A>
												)}
											</Show>
										);
									}}
								</For>
							</div>
						)}
					</For>
				</div>
			</div>

			<div class={styles.mobile}>
				<For each={weeks()}>
					{(week) => (
						<div class={styles.weekSection}>
							<button
								type="button"
								class={styles.weekHeader}
								aria-expanded={isWeekOpen(week.index, week.from, week.to)}
								onClick={() => setOpenWeeks({...openWeeks(), [week.index]: !isWeekOpen(week.index, week.from, week.to)})}
							>
								<span class={styles.weekHeaderText}>
									<span class={styles.weekHeaderHead}>
										<span class={styles.weekHeaderTitle}>{week.label}</span>
										<Show when={weekStatus(week.definition)} keyed>
											{(status) => <span class={`${styles.weekChip} ${styles[status]}`}>{WEEK_STATUS_LABELS[status]}</span>}
										</Show>
									</span>
									<span class={styles.weekHeaderRange}>
										{`${new Date(week.from).getUTCMonth() + 1}/${new Date(week.from).getUTCDate()}`}–{new Date(week.to).getUTCDate()}
										<Show when={week.definition} keyed>
											{(definition) => ` · ${formatFreezeTime(definition.freezeAt.toMillis())} 凍結`}
										</Show>
									</span>
								</span>
								<span class={styles.weekSummary}>{weekSummary(week)}</span>
								<ExpandMore
									sx={{transform: isWeekOpen(week.index, week.from, week.to) ? 'rotate(180deg)' : 'none'}}
								/>
							</button>
							<Show when={isWeekOpen(week.index, week.from, week.to)}>
								<For each={week.cells}>
									{(c) => (
										<A class={rowClass(c)} href={getGamePath(props.athlonId, c.game)}>
											<div class={styles.rowDate}>
												<div class={styles.rowWeekday}>{WEEKDAY_LABELS[c.weekdayIndex]}</div>
												<div class={styles.rowDay}>{new Date(c.date).getUTCDate()}</div>
											</div>
											<div class={styles.rowBody}>
												<div class={styles.rowName}><GameName game={c.game}/></div>
												<div class={styles.cellSub}>
													<span class={styles.rowPoints}>{c.points}点</span>
													{' · '}
													{whenLabel(c)}
												</div>
											</div>
											<div class={styles.rowStatus}>{renderRowStatus(c)}</div>
										</A>
									)}
								</For>
							</Show>
						</div>
					)}
				</For>
			</div>

			<p class={styles.notes}>
				参加できるのは各競技 1 回だけです。各週の凍結後も競技に参加できますが、凍結後に完了した参加は得点に入りません。
			</p>
		</>
	);
};

export default AdventCalendar;
