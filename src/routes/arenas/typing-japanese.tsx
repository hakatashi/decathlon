import {createWindowSize} from '@solid-primitives/resize-observer';
import {Link} from '@solidjs/meta';
import {A, useSearchParams} from '@solidjs/router';
import TextareaAutosize from '@suid/base/TextareaAutosize';
import {Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Typography, useMediaQuery} from '@suid/material';
import {doc, DocumentReference, getFirestore} from 'firebase/firestore';
import {getFunctions, httpsCallable} from 'firebase/functions';
import {last} from 'remeda';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, untrack} from 'solid-js';
import {useUser} from '../arenas';
import styles from './typing-japanese.module.css';
import {isGamePublished} from '~/../lib/advent';
import Doc from '~/components/Doc';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {headerText, setHeaderText} from '~/lib/arenaHeader';
import {Game, TypingJapaneseConfiguration, TypingJapaneseSubmission, UseFireStoreReturn} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';

// 'unsubmitted': the run is over but nothing was submitted and this browser has no record of the run
type Phase = 'loading' | 'waiting' | 'playing' | 'submitting' | 'finished' | 'unsubmitted';

const storageKey = (gameId: string, key: string) => `typing-japanese_${gameId}_${key}`;

// The autosaved text is kept only in the browser. It is tagged with the run it belongs to
// (`run` is the participation's startedAt in milliseconds) so that data of a run removed by a reset is never reused.
const PENDING_RUN = 'pending';

export const reset = (gameId: string) => {
	localStorage.removeItem(storageKey(gameId, 'run'));
	localStorage.removeItem(storageKey(gameId, 'autosave'));
	localStorage.removeItem(storageKey(gameId, 'startTime'));
};

interface OnGameFinishedDialogProps {
	submissionData: UseFireStoreReturn<TypingJapaneseSubmission | null | undefined> | null,
	submitError: string | null,
	onRetry: () => void,
	gamePath: string | null,
}

const normalizeTypingJapaneseText = (input: string) => (
	input.normalize('NFKC')
		.replaceAll(',', '、')
		.replaceAll('.', '。')
		.replaceAll(/\s/g, '')
);

const OnGameFinishedDialog = (props: OnGameFinishedDialogProps) => (
	<Dialog open class={styles.onGameFinishedDialog}>
		<DialogTitle>
			競技は終了しました
		</DialogTitle>
		<DialogContent>
			<DialogContentText>
				<Show when={props.submitError}>
					<Alert
						severity="error"
						sx={{mb: 2}}
						action={<Button color="inherit" size="small" onClick={() => props.onRetry()}>再送信</Button>}
					>
						{props.submitError}
					</Alert>
				</Show>
				<Doc
					data={props.submissionData}
					fallback={
						<Show when={!props.submitError}>
							<CircularProgress color="primary"/>
							<p>スコアを送信しています⋯⋯</p>
						</Show>
					}
				>
					{(submission) => (
						<>
							<Typography variant="h5" component="p">
								スコア: {submission.score}
							</Typography>
							<Typography variant="body1" component="p">
								入力長: {normalizeTypingJapaneseText(submission.submissionText).length}
							</Typography>
							<Show when={submission.editDistance !== undefined}>
								<Typography variant="body1" component="p">
									最小編集距離: {submission.editDistance}
								</Typography>
							</Show>
							<Box mt={1}>
								<For each={submission.diffTokens}>
									{(diff) => (
										<span class={styles[diff.type]}>{diff.token}</span>
									)}
								</For>
							</Box>
						</>
					)}
				</Doc>
			</DialogContentText>
		</DialogContent>
		<DialogActions>
			<Show when={props.submissionData?.data || props.submitError}>
				<Show when={props.gamePath}>
					{(path) => (
						<Button
							component={A}
							href={path()}
						>
							競技ページに戻る
						</Button>
					)}
				</Show>
			</Show>
		</DialogActions>
	</Dialog>
);

const TypingJapanese = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	const isMobileLayout = useMediaQuery('(max-width: 480px)');
	const user = useUser();

	const zoom = createMemo(() => {
		const size = createWindowSize();
		return (size.width * (isMobileLayout() ? 1 : 0.5) - 50) / 800;
	});

	const [text, setText] = createSignal<string>('');
	const [phase, setPhase] = createSignal<Phase>('loading');
	const [textareaEl, setTextareaEl] = createSignal<HTMLTextAreaElement | null>(null);

	const config = createMemo(() => gameData.data?.configuration as TypingJapaneseConfiguration | undefined);
	const isAdmin = createMemo(() => {
		const uid = user()?.uid;
		return uid !== undefined && (gameData.data?.admins ?? []).includes(uid);
	});

	const [submissionData, setSubmissionData] = createSignal<UseFireStoreReturn<TypingJapaneseSubmission | null | undefined> | null>(null);

	createEffect(() => {
		const userData = user();
		if (userData?.uid) {
			const submissionRef = doc(db, 'games', gameId, 'submissions', userData.uid) as DocumentReference<TypingJapaneseSubmission>;
			setSubmissionData(useFirestore(submissionRef));
		}
	});

	const [now, setNow] = createSignal(Date.now());
	const nowTimer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(nowTimer));

	const published = createMemo(() => (gameData.data ? isGamePublished(gameData.data, now()) : false));
	const isGameEnded = createMemo(() => {
		const endAt = gameData.data?.endAt;
		return endAt ? endAt.toMillis() <= now() : false;
	});
	const canStart = createMemo(() => (published() || isAdmin()) && !isGameEnded());

	// The time limit comes from the configuration instead of Game.duration, so that the game page does not offer
	// to start the run outside the arena.
	const participation = useParticipation(() => gameId, () => {
		if (!gameData.data) {
			return undefined;
		}
		return {
			duration: config()?.duration ?? gameData.data.duration,
			endAt: gameData.data.endAt,
		};
	});
	const startTime = createMemo(() => participation.participation()?.startedAt?.toMillis() ?? null);

	const clearRunData = () => {
		reset(gameId);
		setText('');
	};

	// Binds the autosaved text in this browser to the given run, discarding leftovers of any other run
	const syncRunData = (start: number) => {
		const run = localStorage.getItem(storageKey(gameId, 'run'));
		if (run === start.toString()) {
			return;
		}
		if (run !== PENDING_RUN) {
			clearRunData();
		}
		localStorage.setItem(storageKey(gameId, 'run'), start.toString());
	};

	onMount(() => {
		const savedText = localStorage.getItem(storageKey(gameId, 'autosave'));
		if (savedText !== null) {
			setText(savedText);
		}
	});

	const functions = getFunctions();
	const submitTypingJapaneseScore = httpsCallable(functions, 'submitTypingJapaneseScore');
	const [isSubmitInFlight, setIsSubmitInFlight] = createSignal(false);
	const [submitError, setSubmitError] = createSignal<string | null>(null);

	const submitResult = () => untrack(async () => {
		if (isSubmitInFlight() || phase() === 'finished') {
			return;
		}
		setIsSubmitInFlight(true);
		setPhase('submitting');
		setSubmitError(null);

		try {
			await submitTypingJapaneseScore({
				submissionText: text(),
				gameId,
			});
			setPhase('finished');
		} catch (error) {
			setSubmitError(`スコアの送信に失敗しました: ${error}`);
		} finally {
			setIsSubmitInFlight(false);
		}
	});

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}

		const submission = submissionData();
		if (!gameData.data || !submission || submission.loading || participation.loading()) {
			return;
		}

		if (gameData.data.rule.path !== 'gameRules/typing-japanese') {
			throw new PageNotFoundError();
		}

		if (phase() === 'submitting') {
			return;
		}

		if (submission.data) {
			setPhase('finished');
			return;
		}

		if (!participation.isStarted()) {
			setPhase('waiting');
			return;
		}

		// startedAt is null until the server acknowledges the start
		const start = startTime();
		if (start === null) {
			return;
		}

		// A reset deletes the submission before the participation; do not submit again in between
		if (phase() === 'finished') {
			return;
		}

		untrack(() => syncRunData(start));

		if (!participation.isFinished()) {
			setPhase('playing');
		} else if (localStorage.getItem(storageKey(gameId, 'autosave')) === null) {
			// Submitting from here would overwrite the result of the browser used for the run with empty text
			setPhase('unsubmitted');
		} else {
			submitResult();
		}
	});

	createEffect(() => {
		if (phase() === 'playing') {
			textareaEl()?.focus();
		}
	});

	const updateTimer = () => {
		const deadline = participation.deadline();
		if (deadline === null || phase() !== 'playing') {
			setHeaderText('');
			return;
		}
		const remainingSeconds = Math.max(Math.ceil((deadline - Date.now()) / 1000), 0);
		const minutes = Math.floor(remainingSeconds / 60);
		const seconds = remainingSeconds % 60;
		setHeaderText(`${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`);
	};
	createEffect(updateTimer);
	const intervalId = setInterval(updateTimer, 250);
	onCleanup(() => {
		clearInterval(intervalId);
		setHeaderText('');
	});

	const [isStarting, setIsStarting] = createSignal(false);
	const [startError, setStartError] = createSignal<string | null>(null);

	const handleStartGame = async () => {
		if (phase() !== 'waiting' || !canStart() || isStarting()) {
			return;
		}

		setIsStarting(true);
		setStartError(null);
		clearRunData();
		localStorage.setItem(storageKey(gameId, 'run'), PENDING_RUN);
		localStorage.setItem(storageKey(gameId, 'autosave'), '');
		try {
			await participation.start();
		} catch (error) {
			clearRunData();
			setStartError(`競技を開始できませんでした: ${error}`);
		} finally {
			setIsStarting(false);
		}
	};

	const handleKeydown = (event: KeyboardEvent) => {
		if (event.key === 'Enter' && phase() === 'waiting') {
			event.preventDefault();
			handleStartGame();
		}
	};

	window.addEventListener('keydown', handleKeydown);
	onCleanup(() => {
		window.removeEventListener('keydown', handleKeydown);
	});

	const startButtonLabel = () => {
		if (isGameEnded()) {
			return 'この競技は終了しました';
		}
		if (isStarting()) {
			return '開始しています⋯⋯';
		}
		return canStart() ? 'クリック or Enterキーで開始' : '競技開始まで少々お待ちください';
	};

	const gamePath = createMemo(() => {
		const game = gameData.data;
		if (!game) {
			return null;
		}
		return `/athlons/${last(game.athlon.path.split('/'))}/${game.slug}`;
	});

	const pdfUrl = createMemo(() => {
		const url = config()?.textUrl ?? '';
		if (isMobileLayout()) {
			return `https://drive.google.com/viewerng/viewer?${new URLSearchParams({
				embedded: 'true',
				url,
			})}`;
		}
		return url;
	});

	return (
		<main class={styles.app}>
			<Link
				href="https://fonts.googleapis.com/css2?family=BIZ+UDGothic&display=swap"
				rel="stylesheet"
			/>

			{/* eslint-disable-next-line react/iframe-missing-sandbox -- https://github.com/whatwg/html/issues/3958 */}
			<iframe
				title="Typing text PDF"
				class={styles.pdf}
				style={{visibility: phase() === 'playing' || phase() === 'submitting' || phase() === 'finished' ? 'visible' : 'hidden'}}
				src={`${pdfUrl()}#${new URLSearchParams({
					zoom: Math.floor(zoom() * 100).toString(),
					scrollbar: '0',
					pagemode: 'none',
					toolbar: '0',
					navpanes: '0',
				})}()`}
			/>

			<div class={styles.inputAreaWrap}>
				<Show when={phase() === 'waiting'}>
					<div class={styles.startOverlay}>
						<Show when={!published() && isAdmin()}>
							<Alert severity="warning">
								この競技はまだ公開されていません。管理者としてプレビューしています。
							</Alert>
						</Show>
						<Show when={startError()}>
							<Alert severity="error">{startError()}</Alert>
						</Show>
						<Button
							disabled={!canStart() || isStarting()}
							onClick={handleStartGame}
							variant="contained"
							size="large"
						>
							{startButtonLabel()}
						</Button>
					</div>
				</Show>
				<div class={styles.inputScrollArea}>
					<TextareaAutosize
						ref={(textarea) => {
							setTextareaEl(textarea);
						}}
						class={styles.inputArea}
						disabled={phase() !== 'playing'}
						spellcheck={false}
						placeholder="ここに入力します"
						onInput={(event) => {
							const value = event.currentTarget.value;
							setText(value);
							localStorage.setItem(storageKey(gameId, 'autosave'), value);
						}}
						value={text()}
					>
						{text()}
					</TextareaAutosize>
				</div>
				<div class={styles.selfHeaderText}>
					<Typography variant="h5" component="p">
						{headerText()}
					</Typography>
				</div>
			</div>

			<Show when={phase() === 'submitting' || phase() === 'finished'}>
				<OnGameFinishedDialog
					submissionData={submissionData()}
					submitError={submitError()}
					onRetry={submitResult}
					gamePath={gamePath()}
				/>
			</Show>

			<Show when={phase() === 'unsubmitted'}>
				<Dialog open class={styles.onGameFinishedDialog}>
					<DialogTitle>
						競技は終了しました
					</DialogTitle>
					<DialogContent>
						<Alert severity="info">
							競技時間は終了しましたが、まだ結果が提出されていません。
							このブラウザには入力内容の記録がないため、競技を開始したブラウザでこのページを開くと結果が提出されます。
						</Alert>
					</DialogContent>
					<DialogActions>
						<Show when={gamePath()}>
							{(path) => (
								<Button component={A} href={path()}>
									競技ページに戻る
								</Button>
							)}
						</Show>
					</DialogActions>
				</Dialog>
			</Show>
		</main>
	);
};

export default TypingJapanese;
