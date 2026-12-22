import {useSearchParams} from '@solidjs/router';
import {Alert, Box, Button, ButtonGroup, Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography} from '@suid/material';
import {getAuth} from 'firebase/auth';
import {doc, DocumentReference, getFirestore, serverTimestamp, setDoc, writeBatch} from 'firebase/firestore';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, JSX, Match, onCleanup, Show, Switch} from 'solid-js';
import styles from './estimathon.module.css';
import {getSubmissionRevealTime, isGamePublished} from '~/../lib/advent';
import {
	calculateEstimathonScore,
	exponentToValue,
	formatEstimathonNumber,
	formatEstimathonNumberAuto,
	getIntervalScore,
	isInInterval,
	isValidEnd,
	isValidInterval,
	joinScientific,
	parseEstimathonNumber,
	SLIDER_MAX_EXPONENT,
	SLIDER_MIN_EXPONENT,
	splitScientific,
	valueToExponent,
} from '~/../lib/estimathon';
import type {Interval, NumberNotation} from '~/../lib/estimathon';
import Doc from '~/components/Doc';
import MarkdownWithMath from '~/components/MarkdownWithMath';
import ParticipationGate from '~/components/ParticipationGate';
import AllResults from '~/components/estimathon/AllResults';
import Submissions from '~/components/estimathon/Submissions';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setHeaderText} from '~/lib/arenaHeader';
import type {Athlon, EstimathonAnswers, EstimathonConfiguration, EstimathonProblem, Game, Score, UseFireStoreReturn} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';

const SLIDER_STEP = 0.01;
// A tick for every power of ten
const SLIDER_TICKS = Array.from({length: SLIDER_MAX_EXPONENT - SLIDER_MIN_EXPONENT + 1}, (_, i) => SLIDER_MIN_EXPONENT + i);

const DEFAULT_INTERVAL: Interval = {min: 1, max: 1000};

const formatScore = (value: number) => (value < 1e15 ? value.toLocaleString('en-US') : value.toExponential(3));

const formatInterval = (interval: Interval, notation: NumberNotation | 'auto') => {
	const format = (value: number) => (notation === 'auto' ? formatEstimathonNumberAuto(value) : formatEstimathonNumber(value, notation));
	return `[${format(interval.min)}, ${format(interval.max)}]`;
};

const toPercent = (exponent: number) => (exponent - SLIDER_MIN_EXPONENT) / (SLIDER_MAX_EXPONENT - SLIDER_MIN_EXPONENT) * 100;

interface RangeSliderProps {
	interval: Interval,
	disabled: boolean,
	label: string,
	onChange: (interval: Interval) => void,
}

/** A slider with two thumbs on the logarithmic scale from 1 to 1e15 */
const RangeSlider = (props: RangeSliderProps) => {
	const minExponent = createMemo(() => valueToExponent(props.interval.min));
	const maxExponent = createMemo(() => valueToExponent(props.interval.max));

	const handleMinInput = (event: InputEvent & {currentTarget: HTMLInputElement}) => {
		const exponent = Math.min(Number(event.currentTarget.value), maxExponent());
		event.currentTarget.value = String(exponent);
		const min = exponentToValue(exponent);
		props.onChange({min: Math.min(min, props.interval.max), max: props.interval.max});
	};

	const handleMaxInput = (event: InputEvent & {currentTarget: HTMLInputElement}) => {
		const exponent = Math.max(Number(event.currentTarget.value), minExponent());
		event.currentTarget.value = String(exponent);
		const max = exponentToValue(exponent);
		props.onChange({min: props.interval.min, max: Math.max(max, props.interval.min)});
	};

	return (
		<div class={styles.slider}>
			<div class={styles.sliderTrack}>
				<For each={SLIDER_TICKS}>
					{(tick) => <span class={styles.sliderTickMark} style={{left: `${toPercent(tick)}%`}}/>}
				</For>
				<div
					class={styles.sliderRange}
					style={{left: `${toPercent(minExponent())}%`, width: `${toPercent(maxExponent()) - toPercent(minExponent())}%`}}
				/>
				<input
					type="range"
					class={styles.sliderInput}
					min={SLIDER_MIN_EXPONENT}
					max={SLIDER_MAX_EXPONENT}
					step={SLIDER_STEP}
					value={minExponent()}
					// When the thumbs overlap, the one which can move is put on top
					style={{'z-index': minExponent() > (SLIDER_MIN_EXPONENT + SLIDER_MAX_EXPONENT) / 2 ? 2 : 1}}
					disabled={props.disabled}
					aria-label={`${props.label}の最小値`}
					onInput={handleMinInput}
				/>
				<input
					type="range"
					class={styles.sliderInput}
					min={SLIDER_MIN_EXPONENT}
					max={SLIDER_MAX_EXPONENT}
					step={SLIDER_STEP}
					value={maxExponent()}
					style={{'z-index': minExponent() > (SLIDER_MIN_EXPONENT + SLIDER_MAX_EXPONENT) / 2 ? 1 : 2}}
					disabled={props.disabled}
					aria-label={`${props.label}の最大値`}
					onInput={handleMaxInput}
				/>
			</div>
			<div class={styles.sliderTicks}>
				<For each={SLIDER_TICKS}>
					{(tick) => (
						<span class={`${styles.sliderTick} ${tick % 5 === 0 ? '' : styles.sliderTickMinor}`} style={{left: `${toPercent(tick)}%`}}>
							10<sup>{tick}</sup>
						</span>
					)}
				</For>
			</div>
		</div>
	);
};

interface NumberFieldProps {
	label: string,
	value: number,
	notation: NumberNotation,
	disabled: boolean,
	onChange: (value: number) => void,
}

/**
 * A text field for a positive integer in the standard notation.
 * The text is kept while it is edited and reformatted when the value changes elsewhere.
 */
const StandardNumberField = (props: Omit<NumberFieldProps, 'notation'>) => {
	const [text, setText] = createSignal(formatEstimathonNumber(props.value, 'standard'));
	let editing = false;

	createEffect(() => {
		const formatted = formatEstimathonNumber(props.value, 'standard');
		if (!editing) {
			setText(formatted);
		}
	});

	const error = createMemo(() => {
		const value = parseEstimathonNumber(text());
		if (value === null) {
			return '数値を入力してください';
		}
		return isValidEnd(value) ? null : '正の整数を入力してください';
	});

	return (
		<TextField
			class={styles.numberField}
			size="small"
			label={props.label}
			value={text()}
			disabled={props.disabled}
			error={error() !== null}
			helperText={error() ?? ' '}
			inputProps={{inputMode: 'decimal'}}
			onFocus={() => {
				editing = true;
			}}
			onBlur={() => {
				editing = false;
				setText(formatEstimathonNumber(props.value, 'standard'));
			}}
			onChange={(_event, value) => {
				setText(value);
				const parsed = parseEstimathonNumber(value);
				if (parsed !== null && isValidEnd(parsed)) {
					props.onChange(parsed);
				}
			}}
		/>
	);
};

/** Fields for a positive integer in the form of n × 10^m, where n and m are edited separately */
const ScientificNumberField = (props: Omit<NumberFieldProps, 'notation'>) => {
	const initial = splitScientific(props.value);
	const [mantissa, setMantissa] = createSignal(initial.mantissa);
	const [exponent, setExponent] = createSignal(initial.exponent);
	let editing = false;

	const reformat = (value: number) => {
		const parts = splitScientific(value);
		setMantissa(parts.mantissa);
		setExponent(parts.exponent);
	};

	createEffect(() => {
		const {value} = props;
		if (!editing) {
			reformat(value);
		}
	});

	const error = createMemo(() => {
		const value = joinScientific(mantissa(), exponent());
		if (value === null) {
			return '数値を入力してください (指数は整数)';
		}
		return isValidEnd(value) ? null : '正の整数を入力してください';
	});

	const update = (mantissaText: string, exponentText: string) => {
		const value = joinScientific(mantissaText, exponentText);
		if (value !== null && isValidEnd(value)) {
			props.onChange(value);
		}
	};

	const handleFocus = () => {
		editing = true;
	};
	const handleBlur = () => {
		editing = false;
		reformat(props.value);
	};

	return (
		<div class={styles.scientificField}>
			<TextField
				class={styles.mantissaField}
				size="small"
				label={props.label}
				value={mantissa()}
				disabled={props.disabled}
				error={error() !== null}
				helperText={error() ?? ' '}
				inputProps={{inputMode: 'decimal', 'aria-label': `${props.label}の仮数部`}}
				onFocus={handleFocus}
				onBlur={handleBlur}
				onChange={(_event, value) => {
					setMantissa(value);
					update(value, exponent());
				}}
			/>
			<span class={styles.times}>× 10</span>
			<TextField
				class={styles.exponentField}
				size="small"
				value={exponent()}
				disabled={props.disabled}
				error={error() !== null}
				inputProps={{inputMode: 'numeric', 'aria-label': `${props.label}の指数部`}}
				onFocus={handleFocus}
				onBlur={handleBlur}
				onChange={(_event, value) => {
					setExponent(value);
					update(mantissa(), value);
				}}
			/>
		</div>
	);
};

const NumberField = (props: NumberFieldProps) => (
	<Show
		when={props.notation === 'scientific'}
		fallback={<StandardNumberField label={props.label} value={props.value} disabled={props.disabled} onChange={props.onChange}/>}
	>
		<ScientificNumberField label={props.label} value={props.value} disabled={props.disabled} onChange={props.onChange}/>
	</Show>
);

/** The citation of the source of a problem, linked to the URL if any */
const SourceCitation = (props: {problem: EstimathonProblem}) => (
	<Show when={props.problem.sourceUrl} fallback={props.problem.source}>
		{(url) => (
			<Link href={url()} target="_blank" rel="noopener noreferrer">
				{props.problem.source || url()}
			</Link>
		)}
	</Show>
);

interface ProblemCardProps {
	problem: EstimathonProblem,
	index: number,
	submitted: Interval | undefined,
	remainingSubmissions: number,
	onSubmit: (problem: EstimathonProblem, interval: Interval) => Promise<void>,
}

const ProblemCard = (props: ProblemCardProps) => {
	const [interval, setCurrentInterval] = createSignal<Interval>(props.submitted ?? DEFAULT_INTERVAL);
	const [notation, setNotation] = createSignal<NumberNotation>('standard');
	const [busy, setBusy] = createSignal(false);
	const [message, setMessage] = createSignal<{severity: 'success' | 'error', text: string} | null>(null);

	const isValid = createMemo(() => isValidInterval(interval()));
	const intervalScore = createMemo(() => (isValid() ? getIntervalScore(interval()) : null));
	const isSameAsSubmitted = createMemo(() => (
		props.submitted !== undefined && props.submitted.min === interval().min && props.submitted.max === interval().max
	));
	const canSubmit = createMemo(() => isValid() && !busy() && props.remainingSubmissions > 0 && !isSameAsSubmitted());
	// Undefined if no interval has been submitted
	const isCorrect = createMemo(() => (props.submitted ? isInInterval(props.problem.answer, props.submitted) : undefined));
	const cardClass = createMemo(() => {
		if (isCorrect() === undefined) {
			return '';
		}
		return isCorrect() ? styles.problemCorrect : styles.problemWrong;
	});

	const handleSubmit = async (event: Event) => {
		event.preventDefault();
		if (!canSubmit()) {
			return;
		}
		setBusy(true);
		setMessage(null);
		try {
			const submitted = interval();
			await props.onSubmit(props.problem, submitted);
			setMessage(isInInterval(props.problem.answer, submitted)
				? {severity: 'success', text: '提出しました。この区間は正解を含んでいます'}
				: {severity: 'error', text: '提出しました。この区間は正解を含んでいません'});
		} catch (reason) {
			setMessage({severity: 'error', text: `提出できませんでした: ${String(reason)}`});
		} finally {
			setBusy(false);
		}
	};

	return (
		<section class={`${styles.problem} ${cardClass()}`}>
			<div class={styles.problemHeader}>
				<Typography variant="h5" component="h3">
					{props.index + 1}. {props.problem.title}
				</Typography>
				<Show when={isCorrect() !== undefined} fallback={<Chip label="未提出" size="small"/>}>
					<Chip label={isCorrect() ? '正解を含む' : '正解を含まない'} color={isCorrect() ? 'success' : 'error'} size="small"/>
				</Show>
			</div>
			<MarkdownWithMath content={props.problem.statement}/>
			{/* Only the name is shown during the game; the link appears in the results */}
			<Show when={props.problem.source}>
				<Typography variant="body2" color="text.secondary">
					出典: {props.problem.source}
				</Typography>
			</Show>
			<form class={styles.answerForm} onSubmit={handleSubmit}>
				<RangeSlider
					interval={interval()}
					disabled={busy()}
					label={props.problem.title}
					onChange={setCurrentInterval}
				/>
				<div class={styles.inputs}>
					<NumberField
						label="最小値"
						value={interval().min}
						notation={notation()}
						disabled={busy()}
						onChange={(min) => setCurrentInterval((current) => ({...current, min}))}
					/>
					<NumberField
						label="最大値"
						value={interval().max}
						notation={notation()}
						disabled={busy()}
						onChange={(max) => setCurrentInterval((current) => ({...current, max}))}
					/>
					<ToggleButtonGroup
						size="small"
						exclusive
						value={notation()}
						onChange={(_event, value) => {
							if (value === 'standard' || value === 'scientific') {
								setNotation(value);
							}
						}}
					>
						<ToggleButton value="standard">通常表記</ToggleButton>
						<ToggleButton value="scientific">指数表記</ToggleButton>
					</ToggleButtonGroup>
				</div>
				<Show when={props.submitted}>
					<Alert severity="warning">
						再提出すると以前提出された区間は上書きされ、新しい区間が正解を含まなかった場合は不正解扱いとなります
					</Alert>
				</Show>
				<div class={styles.submitRow}>
					<Typography>
						<Show when={intervalScore() !== null} fallback="最小値は最大値以下の正の整数にしてください">
							この区間のスコア: <strong class={styles.intervalScore}>{formatScore(intervalScore() ?? 0)}</strong>
							<span class={styles.formula}> (⌊最大値 / 最小値⌋)</span>
						</Show>
					</Typography>
					<Stack direction="row" alignItems="center" spacing={1}>
						<Show when={isSameAsSubmitted()}>
							<Typography variant="caption" color="text.secondary">区間を変更すると再提出できます</Typography>
						</Show>
						<Show when={!isSameAsSubmitted() && props.remainingSubmissions <= 0}>
							<Typography variant="caption" color="error">提出回数の上限に達しました</Typography>
						</Show>
						<Button type="submit" variant="contained" disabled={!canSubmit()}>
							{props.submitted ? '再提出' : '提出'}
						</Button>
					</Stack>
				</div>
			</form>
			<Show when={props.submitted}>
				{(submitted) => (
					<Typography variant="body2">
						提出済みの区間: {formatInterval(submitted(), notation())}
						{' '}({isCorrect() ? `正解を含む・区間のスコア ${formatScore(getIntervalScore(submitted()))}` : '正解を含まない'})
					</Typography>
				)}
			</Show>
			<Show when={message()}>
				{(current) => <Alert severity={current().severity}>{current().text}</Alert>}
			</Show>
		</section>
	);
};

/** The statement of a problem followed by its answer and explanation, shown after the run */
const ProblemExplanation = (props: {problem: EstimathonProblem, index: number}) => (
	<section class={styles.explanation}>
		<Typography variant="h6" component="h3">{props.index + 1}. {props.problem.title}</Typography>
		<div class={styles.statement}>
			<MarkdownWithMath content={props.problem.statement}/>
		</div>
		<Typography>
			正解: <strong>{formatEstimathonNumberAuto(props.problem.answer)}</strong>
		</Typography>
		<Show when={props.problem.explanation}>
			{(explanation) => <MarkdownWithMath content={explanation()}/>}
		</Show>
		<Show when={props.problem.explanationImage}>
			{(url) => (
				// The figures contain small text, so the full size can be opened in a new tab
				<a href={url()} target="_blank" rel="noopener noreferrer">
					<img class={styles.explanationImage} src={url()} alt={`${props.problem.title}の解説画像`} loading="lazy"/>
				</a>
			)}
		</Show>
	</section>
);

interface ResultsProps {
	configuration: EstimathonConfiguration,
	answers: Record<string, Interval>,

	/** Whether the viewer has started the run. Otherwise only the answers and the explanations are shown. */
	participated: boolean,
}

const Results = (props: ResultsProps) => {
	const score = createMemo(() => calculateEstimathonScore(props.configuration, props.answers));

	return (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">自分の結果と解説</Typography>
			<Show when={props.participated} fallback={<Alert severity="info">あなたはこの競技に参加していません。</Alert>}>
				<Typography>
					スコア: <strong>{formatScore(score().rawScore)}</strong>
					{' '}= ({props.configuration.baseScore ?? 10} + {formatScore(score().correctSum)}) × 2<sup>{score().missedCount}</sup>
				</Typography>
			</Show>
			<TableContainer component={Paper}>
				<Table size="small">
					<TableHead>
						<TableRow>
							<TableCell>問題</TableCell>
							<TableCell align="right">正解</TableCell>
							<TableCell align="right">提出した区間</TableCell>
							<TableCell>結果</TableCell>
							<TableCell align="right">区間のスコア</TableCell>
							<TableCell>出典</TableCell>
						</TableRow>
					</TableHead>
					<TableBody>
						<For each={props.configuration.problems}>
							{(problem, index) => {
								const result = () => score().results[index()];
								return (
									<TableRow>
										<TableCell>{index() + 1}. {problem.title}</TableCell>
										<TableCell align="right">{formatEstimathonNumberAuto(problem.answer)}</TableCell>
										<TableCell align="right">
											<Show when={result()?.interval} fallback="-">
												{(interval) => formatInterval(interval(), 'auto')}
											</Show>
										</TableCell>
										<TableCell>
											<Show
												when={result()?.interval}
												fallback={<Chip size="small" label="未提出"/>}
											>
												<Chip
													size="small"
													label={result()?.isCorrect ? '正解' : '不正解'}
													color={result()?.isCorrect ? 'success' : 'error'}
												/>
											</Show>
										</TableCell>
										<TableCell align="right">{result()?.isCorrect ? formatScore(result()?.intervalScore ?? 0) : '-'}</TableCell>
										<TableCell><SourceCitation problem={problem}/></TableCell>
									</TableRow>
								);
							}}
						</For>
					</TableBody>
				</Table>
			</TableContainer>
			<For each={props.configuration.problems}>
				{(problem, index) => <ProblemExplanation problem={problem} index={index()}/>}
			</For>
		</Stack>
	);
};

const EstimathonArena = (props: {game: Game, gameId: string}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));
	const gameId = props.gameId;

	const configuration = createMemo(() => props.game.configuration as EstimathonConfiguration);
	const problems = createMemo(() => configuration().problems ?? []);

	const participation = useParticipation(() => gameId, () => props.game);

	// Game admins can preview the arena before the game is published
	const isAdmin = createMemo(() => {
		const uid = authState.data?.uid;
		return uid !== undefined && (props.game.admins ?? []).includes(uid);
	});

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	const [answersData, setAnswersData] = createSignal<UseFireStoreReturn<EstimathonAnswers | null | undefined> | null>(null);
	const [scoreData, setScoreData] = createSignal<UseFireStoreReturn<Score | null | undefined> | null>(null);
	createEffect(() => {
		const uid = authState.data?.uid;
		if (uid) {
			setAnswersData(useFirestore(doc(db, 'games', gameId, 'estimathonAnswers', uid) as DocumentReference<EstimathonAnswers>));
			setScoreData(useFirestore(doc(db, 'games', gameId, 'scores', uid) as DocumentReference<Score>));
		}
	});

	const answers = createMemo((): Record<string, Interval> => {
		const intervals = answersData()?.data?.answers ?? {};
		return Object.fromEntries(Object.entries(intervals).map(([problemId, {min, max}]) => [problemId, {min, max}]));
	});
	const submissionCount = createMemo(() => answersData()?.data?.submissionCount ?? 0);
	const remainingSubmissions = createMemo(() => Math.max(0, configuration().maxSubmissions - submissionCount()));
	const answeredCount = createMemo(() => problems().filter((problem) => answers()[problem.id]).length);
	const currentScore = createMemo(() => calculateEstimathonScore(configuration(), answers()));
	const correctCount = createMemo(() => currentScore().results.filter((result) => result.isCorrect).length);

	const handleSubmit = async (problem: EstimathonProblem, interval: Interval) => {
		const uid = authState.data?.uid;
		if (!uid) {
			throw new Error('ログインしてください');
		}
		if (!isValidInterval(interval)) {
			throw new Error('区間が正しくありません');
		}
		if (remainingSubmissions() <= 0) {
			throw new Error('提出回数の上限に達しています');
		}
		const ref = doc(db, 'games', gameId, 'estimathonAnswers', uid);
		const submitted = {min: interval.min, max: interval.max, submittedAt: serverTimestamp()};
		// Every submission is also recorded in estimathonSubmissions in the same batch (required by firestore.rules)
		const submissionNumber = submissionCount() + 1;
		const batch = writeBatch(db);
		if (answersData()?.data) {
			batch.update(ref, {
				[`answers.${problem.id}`]: submitted,
				submissionCount: submissionNumber,
				lastProblemId: problem.id,
				updatedAt: serverTimestamp(),
			});
		} else {
			batch.set(ref, {
				athlon: props.game.athlon,
				userId: uid,
				answers: {[problem.id]: submitted},
				submissionCount: submissionNumber,
				lastProblemId: problem.id,
				updatedAt: serverTimestamp(),
			});
		}
		batch.set(doc(db, 'games', gameId, 'estimathonSubmissions', `${uid}_${submissionNumber}`), {
			athlon: props.game.athlon,
			userId: uid,
			problemId: problem.id,
			min: interval.min,
			max: interval.max,
			submissionNumber,
			submittedAt: serverTimestamp(),
		});
		await batch.commit();
	};

	const isGameEnded = createMemo(() => props.game.endAt !== null && props.game.endAt.toMillis() <= now());

	// The answers of all the participants are readable by those who have finished their own run, by everyone from the earliest of
	// the game's end, the freeze of its week and the end of the athlon, and by game admins at any time (must agree with firestore.rules)
	const athlonData = useFirestore(props.game.athlon as DocumentReference<Athlon>);
	const isAllResultsRevealed = createMemo(() => {
		// finishedAt is null until the server acknowledges the write. Reading the answers of others before that would be denied.
		const ownRun = participation.participation();
		if (ownRun?.status === 'finished' && ownRun.finishedAt) {
			return true;
		}
		if (isGameEnded()) {
			return true;
		}
		const athlon = athlonData.data;
		if (!athlon) {
			return false;
		}
		const revealTime = getSubmissionRevealTime(props.game, athlon);
		return revealTime !== null && revealTime <= now();
	});
	const isOver = createMemo(() => participation.isFinished() || isGameEnded());

	// Once the run has started (and for game admins at any time), the arena is split into tabs
	const [searchParams, setSearchParams] = useSearchParams();
	// During the run, only the own history is shown even if the results have been revealed by the freeze
	const canViewAllResults = createMemo(() => (
		Boolean(authState.data) && (isAdmin() || (isAllResultsRevealed() && !participation.isPlaying()))
	));
	const tabs = createMemo(() => {
		const list: {id: string, label: string}[] = [{id: 'main', label: isOver() ? '自分の結果と解説' : '問題'}];
		if (canViewAllResults()) {
			list.push({id: 'all', label: '全参加者の結果'});
		}
		if (authState.data) {
			list.push({id: 'submissions', label: '提出一覧'});
		}
		return list;
	});
	const showTabs = createMemo(() => participation.isPlaying() || isOver() || isAdmin());
	const currentTab = createMemo(() => {
		const tab = Array.isArray(searchParams.tab) ? searchParams.tab[0] : searchParams.tab;
		return showTabs() && tabs().some(({id}) => id === tab) ? tab : 'main';
	});

	// The score is written to `scores` automatically once an interval is submitted.
	// tiebreakScore is the seconds from the start to the last submission.
	let lastWritten: string | null = null;
	createEffect(() => {
		const uid = authState.data?.uid;
		const data = answersData()?.data;
		const startedAt = participation.participation()?.startedAt?.toMillis();
		if (!uid || !data?.updatedAt || startedAt === undefined || scoreData()?.loading !== false) {
			return;
		}
		const {rawScore} = currentScore();
		const tiebreakScore = Math.max(0, Math.round((data.updatedAt.toMillis() - startedAt) / 1000));
		const stored = scoreData()?.data;
		if (stored && stored.rawScore === rawScore && stored.tiebreakScore === tiebreakScore) {
			return;
		}
		const key = `${rawScore}/${tiebreakScore}`;
		if (lastWritten === key) {
			return;
		}
		lastWritten = key;
		setDoc(doc(db, 'games', gameId, 'scores', uid), {
			athlon: props.game.athlon,
			rawScore,
			tiebreakScore,
			user: uid,
		}).catch(() => {
			lastWritten = null;
		});
	});

	createEffect(() => {
		if (participation.isPlaying()) {
			setHeaderText(`スコア: ${formatScore(currentScore().rawScore)} / 残り提出回数: ${remainingSubmissions()}`);
		} else {
			setHeaderText('');
		}
	});
	onCleanup(() => setHeaderText(''));

	const status = () => (
		<Paper class={styles.status} variant="outlined">
			<Typography>
				提出回数: <strong>{submissionCount()}</strong> / {configuration().maxSubmissions}
				{' '}(残り {remainingSubmissions()} 回)・提出済みの問題: <strong>{answeredCount()}</strong> / {problems().length}
			</Typography>
			<Typography>
				現在のスコア: <strong class={styles.currentScore}>{formatScore(currentScore().rawScore)}</strong>
				{' '}= ({configuration().baseScore ?? 10} + {formatScore(currentScore().correctSum)}) × 2<sup>{currentScore().missedCount}</sup>
			</Typography>
			<Typography variant="body2" color="text.secondary">
				正解を含む区間: {correctCount()} 問・正解を含まない区間または未提出: {currentScore().missedCount} 問
			</Typography>
		</Paper>
	);

	const mainTab = (): JSX.Element => (
		<>
			{/* Those who did not start the run before the end of the game see only the answers and the explanations */}
			<Show when={!(isGameEnded() && !participation.isStarted())}>
				<ParticipationGate game={props.game} participation={participation}>
					{status()}
					<Show when={answersData()?.data !== undefined}>
						<For each={problems()}>
							{(problem, index) => (
								<ProblemCard
									problem={problem}
									index={index()}
									submitted={answers()[problem.id]}
									remainingSubmissions={remainingSubmissions()}
									onSubmit={handleSubmit}
								/>
							)}
						</For>
					</Show>
				</ParticipationGate>
			</Show>
			<Show when={isOver() && !participation.loading()}>
				<Results configuration={configuration()} answers={answers()} participated={participation.isStarted()}/>
			</Show>
		</>
	);

	return (
		<div class={styles.root}>
			<Show
				when={isGamePublished(props.game, now()) || isAdmin()}
				fallback={<Alert severity="info">この競技はまだ公開されていません。</Alert>}
			>
				<Show when={!isGamePublished(props.game, now()) && isAdmin()}>
					<Alert severity="warning">この競技はまだ公開されていません。管理者としてプレビューしています。</Alert>
				</Show>
				<Show
					when={problems().length > 0}
					fallback={<Alert severity="info">競技開始まで少々お待ちください。</Alert>}
				>
					<Show when={showTabs()}>
						<Box textAlign="center">
							<ButtonGroup variant="outlined" size="large">
								<For each={tabs()}>
									{(tab) => (
										<Button
											variant={currentTab() === tab.id ? 'contained' : 'outlined'}
											onClick={() => setSearchParams({tab: tab.id})}
										>
											{tab.label}
										</Button>
									)}
								</For>
							</ButtonGroup>
						</Box>
					</Show>
					{/* Kept mounted while hidden so that the intervals being edited survive switching tabs */}
					<div class={styles.mainTab} hidden={currentTab() !== 'main'}>
						{mainTab()}
					</div>
					<Switch>
						<Match when={currentTab() === 'all'}>
							<AllResults
								gameId={gameId}
								configuration={configuration()}
								uid={authState.data?.uid}
								isAdminPreview={!isAllResultsRevealed()}
							/>
						</Match>
						<Match when={currentTab() === 'submissions' && authState.data?.uid}>
							{(uid) => (
								// Remounted when the submissions of others become viewable, since the query changes
								<Show
									when={canViewAllResults()}
									fallback={
										<Submissions
											gameId={gameId}
											configuration={configuration()}
											uid={uid()}
											showAll={false}
											isAdminPreview={false}
										/>
									}
								>
									<Submissions
										gameId={gameId}
										configuration={configuration()}
										uid={uid()}
										showAll
										isAdminPreview={!isAllResultsRevealed()}
									/>
								</Show>
							)}
						</Match>
					</Switch>
				</Show>
			</Show>
		</div>
	);
};

const Estimathon = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}
		if (gameData.data && gameData.data.rule.path !== 'gameRules/estimathon') {
			throw new PageNotFoundError();
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => <EstimathonArena game={game} gameId={gameId}/>}
		</Doc>
	);
};

export default Estimathon;
