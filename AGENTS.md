# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Decathlon is a full-stack web application for managing competitive programming/skill competitions called "Athlons". It supports multiple challenge types: codegolf, typing, SQL, reversing, bitflip procon, quantum computing, prompt engineering, and esolang (esoteric programming languages).

### Sister Projects

- **`decathlon-infra` (`../decathlon-infra/`)**: Infrastructure-as-Code (Terraform/Packer) repository managing GCP/Firebase resources (`tsg-decathlon`), Firestore documents (`gameRules`, `athlons`, `games`), competition problem assets (`assets/`), and worker VM configuration. Refer to `../decathlon-infra/` as needed when checking GCP/Firebase configuration, actual Firestore document definitions/data, or competition assets.
- **`esolang-battle-2` (`../esolang-battle-2/`)**: Separate worker repository that executes submitted code in Docker containers via BullMQ (see [Code Execution Pipeline](#code-execution-pipeline)).

## Commands

### Frontend (root)
```sh
npm run dev          # Start development server
npm run build        # Build production bundle
npm run lint         # Run ESLint with auto-fix
npm test             # Run Playwright E2E tests (requires built app)
npx tsc --noEmit     # Type-check only
```

### Cloud Functions (`functions/`)
```sh
cd functions
npm run build        # Compile TypeScript
npm run build:watch  # Watch mode
npm run serve        # Build + start Firebase emulators locally
npm run deploy       # Deploy to Firebase
npm run lint         # ESLint check
```

### Running a single Playwright test
```sh
npx playwright test --grep "test name"
npx playwright test tests/e2e.spec.ts --project=chromium
```

## Architecture

This is a monorepo with two deployable units:

**`/src` — SolidStart frontend**
- Solid.js + SolidStart with file-based routing grouped into layouts: `(home)/` and `(fullscreen)/`
- Talks to Firestore directly via `solid-firebase` for real-time data (no dedicated API layer)
- Firebase Auth with Slack OIDC for authentication
- Material Design UI via SUID

**`/functions` — Firebase Cloud Functions**
- Firestore triggers + `onCall` HTTP endpoints
- Handles: user eligibility (Slack team membership check), score calculations, ranking updates, prompt engineering evaluation
- Connects to Slack API for user validation

**`/lib/scores.ts` — Shared scoring utilities** used by both frontend and functions.

**`/src/lib/schema.d.ts`** defines all Firestore data model interfaces. This is the authoritative source for data shapes: `Athlon`, `Game`, `Score`, `Submission`, `Ranking`, `User`, `Writeup`, `Rule`, `GameRule`, `ReferenceRecord`, etc.

### Data Flow
- Submissions and results are stored in Firestore
- Cloud Functions trigger on Firestore writes to compute scores and rankings
- The frontend reads rankings and scores in real-time via Firestore subscriptions
- Rankings are pre-computed and stored; the frontend does not calculate them

### Reference Records
Admins can record reference scores (e.g. AI agent benchmarks) for each athlon. `ReferenceRecord` documents live in `athlons/{athlonId}/referenceRecords/`. They appear in leaderboards after each game ends with a "参考" badge (identified by `referenceRecordId` in `AthlonRanking`). Reference entries **do not** affect other participants' ranking points. Admin control pages are at `/athlons/{id}/referenceRecords` and `/athlons/{id}/referenceRecords/{recordId}`.

### User Pages
`/users` lists all users sorted by `participationCount` (number of athlons participated in). `/users/{userId}` shows a user profile with summary stats and per-athlon results. The `description` field on `User` is editable from the settings page. `participationCount` is a computed field updated automatically by the `onRankingWritten` Cloud Function — do not set it manually.

### Records After the Freeze
Once `athlon.weeks[i].frozen` is set, the per-game leaderboard and the in-arena rankings (codegolf, diff, bitflip, esolang and the problem-solving scoreboard) rank the records in `games/{gameId}/frozenScores`. Live scores which are missing from the snapshot or differ from it are listed below with a "凍結後" chip, without a rank or point (`getPostFreezeScores` in `lib/advent.ts`, `useFrozenRecords`). Codegolf compares only `tiebreakScore`, since its `rawScore` is relative and changes with others' submissions. The arena `ranking` documents are not snapshotted, so some columns of an official record replaced after the freeze are shown as "—".

### Worker Status
`system/worker` (`WorkerStatus`; defined in `../decathlon-infra/system.tf`) tells whether the execution worker accepts submissions. A missing document means that it is running. While `isAvailable` is false, the arenas judged by the worker (`WORKER_RULE_PATHS` in `src/lib/useWorkerStatus.tsx`, mirrored by `usesWorker` in `firestore.rules`) show a notice (`message`, or the default text) and disable submissions, the esolang code test and the start of a per-participant run. `firestore.rules` rejects them too, and `enqueueJob` in `functions/src/submissions.ts` marks a submission that slipped through as `error` instead of queueing it. Add a new worker-judged game rule to both lists.

### Game Admin Preview
`Game.admins` is an array of user IDs who can preview and interact with a game even when the game is not yet published (enabled=false). Used in the esolang and quantum-computing arenas. A warning banner is shown when a user is viewing in admin-preview mode.

### Bitflip Procon
In the `bitflip-procon` game (`src/routes/arenas/bitflip-procon.tsx`), participants submit a patched ELF binary that must pass all the testcases of a competitive-programming-style problem. The score is the bitwise Hamming distance from the challenge binary (`lib/bitflip.ts`, shared by the frontend and functions; length difference counts as 8 bitflips per byte). Lower is better.

- `games/{gameId}/submissions/{id}` holds only metadata and results and is readable by all signed-in users during the game. The binary itself lives in `games/{gameId}/submissionCodes/{id}` (created in the same batch; readable only by the author until the game ends).
- Testcases (sample + hidden) live in `games/{gameId}/secrets/bitflip-procon`, which is not readable from clients.
  - A testcase has either an inline `input` or an `inputPath` (Cloud Storage object), since a Firestore document is limited to 1 MiB. `output` is always inline.
  - `onSubmissionCreated` passes an `inputPath` to the worker as `stdinPath` (with `storageBucket`), and the worker downloads it. Never inline large inputs into the job: the whole job is stored in the Redis of the queue, whose memory is about 30 MB (advent-2026 has 31 MB of inputs).
- Binaries of the others become readable at `endAt`; with `Game.duration`, at the earliest of `endAt`, the freeze of the week and the end of the athlon (`getSubmissionRevealTime`).
- With `Game.duration`, the game is played in per-participant runs like reversing-diff: the problem is hidden until the participant starts, and `firestore.rules` and `onSubmissionCreated` accept submissions only during the run.
- A submitted binary is limited to 1000000 bytes (`firestore.rules` and `MAX_BINARY_SIZE` in the arena; keep it below the 1 MiB Firestore document limit, since the binary is stored in `submissionCodes`).
- The challenge binary is stored in Cloud Storage at `assets/bitflip-procon/{filename}` (`configuration.files`).
- Binaries are executed by the `hakatashi/bitflip-procon` image (defined in `../diff-challenge/langs/bitflip-procon`).

### Reversing Diff
In the `reversing-diff` game (`src/routes/arenas/reversing-diff.tsx`), participants submit source code whose build is as close as possible to a given binary.

- A game without `Game.duration` is open to everyone from publication until `endAt`, and others' submissions become readable after `endAt`.
- A game with `duration` is played in per-participant runs (`games/{gameId}/participations/{uid}`). The rule and files are hidden in the arena until the participant starts, and submissions are accepted only during the run (checked by both `firestore.rules` and `onSubmissionCreated`).
- In such a game, others' codes become readable at the earliest of the game's `endAt`, the freeze of its week and the end of the athlon (`getSubmissionRevealTime` in `lib/advent.ts`, mirrored in `firestore.rules`).

### Listening Math
In the `listening-math` game (`src/routes/arenas/listening-math.tsx`), questions are read aloud one after another in the browser; scoring is a self-reported correct count entered via the normal score record dialog (`isScoreUserEditable`).

- `ListeningMathConfiguration` (`src/lib/schema.d.ts`) holds everything, including answers and explanations (participants are trusted): `questions[]` (`audioUrl`, `text`, `answer`, `explanation` with `$...$` math, `source`), `checkAudioUrl`, `intervalSeconds` (default 3) and `finishDelaySeconds` (default 10).
- Playback is derived from a timeline (`src/lib/listeningMath.ts`) based on the audio durations and the start time, so reloading mid-playback resumes at the right position. Pressing start creates `games/{gameId}/participations/{uid}`, which makes the game one-shot per user. The game deliberately has no `duration`, so the generic `ParticipationGate` on the game page is not shown.
- Audio files live in Cloud Storage (uploaded by `decathlon-infra/listening_math_audio.tf`).

### CNN Reversing
In the `cnn-reversing` game (`src/routes/arenas/cnn-reversing.tsx`), participants paint a 128x128 binary image and try to maximize the output of a secret CNN, which runs in the browser (`src/lib/cnn.ts`).

- The score is the model output (logit) minus the output for a blank canvas, so a blank canvas always scores 0. The offset is computed from the loaded model, not configured. Negative scores are recorded as `rawScore` 0.
- `CnnReversingConfiguration.hints[]` (`showAfter` in milliseconds from the participant's start, `text` in Markdown) are shown during the run once their time has passed.
- A run is a `games/{gameId}/participations/{uid}` document and is one-shot. The time limit is `configuration.duration` (milliseconds; `endAt` is also respected). The game deliberately has no `duration`, so the generic `ParticipationGate` on the game page is not shown.
- The drawing and the evaluation history stay in `localStorage`, tagged with the run's `startedAt` so that data of a reset run is discarded. When the time is up, the best evaluation is submitted automatically, but only from a browser that has data of the run.

### Estimathon
In the `estimathon` game (`src/routes/arenas/estimathon.tsx`, `gameRules/estimathon`), participants submit an interval [min, max] of positive integers which should contain the answer of each estimation problem.

- `EstimathonConfiguration` (`src/lib/schema.d.ts`) holds `problems[]` (`id`, `title`, `statement` in Markdown, `answer`, `source` and `sourceUrl` (the citation; only the name `source` is shown during the game, and the results link it to `sourceUrl`), `explanation`, `explanationImage` (URL of a figure)), `maxSubmissions` (in total over all the problems) and `baseScore` (default 10). Answers live in the configuration (participants are trusted) and are judged on the client (`lib/estimathon.ts`).
- Once the participant's run is over (or the game has ended), the results show for every problem its statement, answer, explanation and explanation image. The figures are in `decathlon-infra/assets/{contest}/estimathon/images/`, and `estimathon.tf` turns the file name in `problems.json` into the public URL.
- The run is managed by the generic participation (`Game.duration`). The latest interval of each problem is stored in `games/{gameId}/estimathonAnswers/{uid}`; each write submits one interval (`lastProblemId`) and increments `submissionCount`. `firestore.rules` accepts it only during the run and up to `maxSubmissions`.
- Every submission, including resubmissions, is also recorded in `games/{gameId}/estimathonSubmissions/{uid}_{submissionNumber}` (`EstimathonSubmission`), written in the same batch as `estimathonAnswers`; `firestore.rules` requires both writes together and checks that they match (`submissionNumber` = the new `submissionCount`). In advent-2026, only one participant played before this collection was introduced; their submissions were restored from the Firestore PITR, except for `submissionNumber` 13 and 17, whose intervals are unknown. The earlier submissions of system-test-2 are not recorded. `resetGameSubmission` deletes both.
- Once the participant's run has started (and for game admins at any time), the arena is split into tabs: 「自分の結果と解説」 (「問題」 until the run is over), 「全参加者の結果」 and 「提出一覧」 (`src/components/estimathon/Submissions.tsx`). During the run, 「全参加者の結果」 is not shown and 「提出一覧」 lists only the participant's own submissions, even after the freeze (except for game admins); once the participant has finished their run, those of others are shown too. The problem tab stays mounted while hidden, so that intervals being edited are not lost.
- Score: `rawScore` = (baseScore + Σ floor(max/min) of the correct intervals) × 2^(number of wrong or missing problems), and **lower is better**. `tiebreakScore` = seconds from the start to the last submission (`tiebreakOrder: 'asc'`). Whether a submitted interval contains the answer is shown immediately, together with the current score, and the arena writes `scores/{uid}` automatically after each submission. Set `maxRawScore` very large (e.g. `1e300`) and `isScoreUserEditable` to false.
- The results of all the participants (`src/components/estimathon/AllResults.tsx`, built by `lib/estimathonStats.ts`) are shown in the arena once `estimathonAnswers` of others become readable (to participants whose own run is `finished`; to everyone from the earliest of `endAt`, the freeze of the week and the end of the athlon; to game admins at any time): the standings with the result of each problem as coloured cells, and a chart of each problem with everyone's intervals on the logarithmic scale against the answer. Participants who are still playing are included with their current answers. They are read directly from Firestore, without a callable function.
- Use the `log-score-and-rank` score configuration, which is the only one where a lower raw score is better (`isLowerRawScoreBetter` in `lib/scores.ts`; rankings sort with `compareScoreRecords`). The point is the score point maxPoint × (1 − rankRatio) × scoreWeight / (log_{logarithmBase}(rawScore / minRawScore) + scoreWeight) plus the rank point maxPoint × rankRatio × rankWeight / (rank + rankWeight − 1).

### Problem Solving
The `problem-solving` game (`src/routes/arenas/problem-solving.tsx`) is a generic arena for AtCoder-style answer-submission contests (sort riddles, illustrated palindrome quizzes, etc.). Games using it set `Game.arena = 'problem-solving'` (the arena, Firestore rules and `resetGameSubmission` all key on this field, not on the game rule), so each contest can have its own `gameRules` document (name, icon, description) while sharing the arena.

- `ProblemSolvingConfiguration` (`src/lib/schema.d.ts`): `problems[]` (`statement` Markdown, `image`, `attachments[]` (`name`, `url`; download links for distributed files such as CTF binaries), `score`, `answers`, per-problem `normalizer` and `validator`, `hints[]`, `explanation`) and `wrongPenaltySeconds` (per game; 0 means no penalty). Correct answers live in the configuration (participants are trusted) and answers are judged on the client. To keep answers secret (e.g. CTF flags), use `answerHashes` (lowercase hex SHA-256 of the *normalized* answer) instead of `answers`; this only protects answers that cannot be brute-forced, and such answers are not revealed after the game ends.
- Normalizers (`none`, `trim`, `nfkc`, `nfkc-ignore-space`, `hiragana`, `katakana`, `loose`) and validators (`none`, `hiragana-only`, `hiragana-palindrome`, `sorted-chars-match`) are implemented in `lib/problemSolving.ts`; the configuration only selects one by name. An answer that fails the validator cannot be submitted and is neither a wrong answer nor penalized.
- `explanation` is an optional short note in Markdown (a few lines at most, e.g. the natural spelling of the answer). It is shown on the problem card only after the participant has solved the problem or their run is read-only (finished, timed out, or the game has ended).
- Hints are opened at any time and in any order; each adds `penaltySeconds`. Openings are stored in `games/{gameId}/hintOpenings/{uid}_{problemId}_{hintId}`; submissions in `games/{gameId}/submissions/{autoId}` (readable by the author, and by everyone after the game ends).
- Score: `rawScore` = sum of `score` of the solved problems (not converted to 100 points; use `scoreConfiguration` accordingly), `tiebreakScore` = seconds from the participant's start to the last correct submission plus all penalties (wrong answers and hints opened before solving, of solved problems only). `tiebreakOrder` should be `asc`. The arena writes `scores/{uid}` automatically (`calculateProblemSolvingScore`), so `isScoreUserEditable` should be false.
- Matrix reasoning (`gameRules/matrix-reasoning`): boards (grids of cells; `boardRows` x `boardColumns`, not always 3x3) are arranged in 3 rows and 3 columns, the boards of each row follow a common rule, and the participant fills all the cells of the hidden bottom-right board. A problem with `matrix` (`ProblemSolvingMatrix` in `schema.d.ts`) is shown and edited by `src/components/ProblemSolvingMatrix.tsx` instead of the text field: the cells are painted with the selected symbol (`symbols[]`: one-character `value`, `label`, optional `color` and `image`). `boards` holds the other 8 boards as strings of the cell values in row-major order (null hides a board), and the answer string has the same form (e.g. `000000010`); write `answers` in this form and use the `none` normalizer.
- With `configuration.singleAttempt`, each problem can be answered only once (a wrong answer closes it too). The submission id is then fixed to `{uid}_{problemId}`, which `firestore.rules` enforces, so a second submission would be an update and is rejected.
- The AtCoder-style scoreboard (who solved which problem, when, and with what penalty) is shown inside the arena only to a participant whose own run is over (finished or past their time limit) or after the game's `endAt`; until then others' submissions and hint openings are not readable. Only participants who are done appear in it, so it keeps updating as others finish. The ordinary leaderboard outside the arena is unchanged. `duration` and `endAt` control the participation time as usual.

### AtCoder Virtual Contest
In the `atcoder` game (`src/routes/arenas/atcoder.tsx`, `gameRules/atcoder`; separate from `atcoder-speedrun`), no contest is held on decathlon itself. The arena only provides virtual participation in a set of past AtCoder problems that can be started at any time.

- `AtcoderVirtualConfiguration` (`src/lib/schema.d.ts`): `problems[]` (`label`, `title`, `contestId`, `problemId`, `score`), `durationSeconds` and `wrongPenaltySeconds`. The game deliberately has no `duration`, so the generic `ParticipationGate` is not shown and the manual score record dialog stays available (for participants of virtual contests held on AtCoder Problems itself).
- Pressing start with an AtCoder user ID creates `games/{gameId}/atcoderParticipations/{uid}` (`atcoderUserId`, `startedAt`; create-only, so the run is one-shot and the ID cannot be changed).
- Submissions are fetched in the browser from the AtCoder Problems API (`lib/atcoderVirtual.ts`), once when the page opens and then only when the participant presses the refresh button (the API lags behind AtCoder considerably). Refreshing is allowed after the time limit too; only submissions within `[startedAt, startedAt + durationSeconds)` are counted.
- Score: `rawScore` = sum of `score` of the accepted problems, `tiebreakScore` = seconds from the start to the last AC plus `wrongPenaltySeconds` per wrong submission (WA/TLE/MLE/RE/OLE/QLE; not CE) before the first AC of accepted problems. `tiebreakOrder` should be `asc` and `maxRawScore` must be at least the total score. After the time limit, the participant registers the current result to `scores/{uid}` with a button. The manual score record dialog also asks for the last AC time (minutes and seconds) for this rule.

### Tahoiya
In the `tahoiya` game (`src/routes/arenas/tahoiya.tsx`, `gameRules/tahoiya`), participants invent dictionary-style meanings of words from their readings alone, and then guess the true meanings among the invented ones.

- `TahoiyaConfiguration` (`src/lib/schema.d.ts`) holds only the public part: `words[]` (`id`, `ruby` in hiragana), `registrationEndAt` and `maxDecoys` (default 5). The answers (`word`, `meaning`, `source`, `sourceUrl`) live in `games/{gameId}/secrets/tahoiya`, which is not readable from clients.
- Registration phase (until `registrationEndAt`; it starts before `publishAt`, so the arena link on the game page is enabled before publication): participants write `games/{gameId}/tahoiyaMeanings/{uid}_{wordId}` directly. These are readable only by the author and game admins.
- Guessing phase (from `registrationEndAt`, once published, until `endAt` or the end of the athlon): handled entirely by the callable functions in `functions/src/tahoiya.ts`. `getTahoiyaGuess` with `create: true` fixes the choices for the caller in `tahoiyaGuesses/{uid}`: for each word, up to `maxDecoys` meanings of other participants, preferring those shown the fewest times so far (`tahoiyaState/state.exposures`; `selectDecoys` in `lib/tahoiya.ts`). `submitTahoiyaGuess` grades all words at once (one-shot) and returns the answers.
- `getTahoiyaOverview` returns all the registered meanings of each word and who picked which choice (with the exposure counts). It is available to participants who have answered, to game admins (`Game.admins`; also during the registration phase) and to everyone after the game has ended. The arena shows it below the results.
- Score: `rawScore` = 10 × (correct guesses + picks of the participant's meanings by others), with no upper limit (set `maxRawScore` large enough; the scores are written by the Admin SDK). The functions rewrite `scores/{uid}` of the guesser and of the authors of the picked meanings, so `isScoreUserEditable` should be false. `resetGameSubmission` does not undo tahoiya guesses.

### Control Contest
In the `control-contest` game (`src/routes/arenas/control-contest.tsx`, `gameRules/control-contest`), participants submit a Python program that controls an object in a simulator with disturbances (closed-loop control) interactively, and compete for the score of the simulation.

- The judge runs on the esolang-battle-2 worker with the `hakatashi/control-contest` image (`../diff-challenge/langs/control-contest`). Its `judge.py` runs as root, loads the simulator, and runs the submitted program as an unprivileged user that cannot read the testcases. The code of the job is two base64 lines: the simulator and the submission.
- The simulator (a Python module with a `Simulation(case)` class; see the docstring of the judge for the interface) and the testcases (`name`, `isPublic`, `input` = JSON with `case` passed to the simulator and optional `timeLimit`) live in `games/{gameId}/secrets/control-contest`, which is not readable from clients. The simulator is problem-specific, so new problems need no image update.
- Public testcases always run before hidden ones (`sortControlContestTestcases` in `lib/controlContest.ts`), since the program could leave files behind and only public testcases report its stderr.
- `submissions/{id}` keeps `score` (total of the hidden testcases, or of the public ones if there are none), `publicScore`, the per-testcase results of the public testcases and only a summary (`hiddenSummary`) of the hidden ones. Each participant's best `score` (earliest among ties) goes to `ranking/{uid}` and `scores/{uid}` as `rawScore`; use `max-ratio` with `tiebreakOrder: 'asc'` and set `maxRawScore` to the maximum total.
- The simulation results of the public testcases are stored as a JSON string in `games/{gameId}/submissionTraces/{submissionId}` and replayed by `ControlVisualizer` (`src/components/ControlVisualizer.tsx`) on the submission page. The visualizer tab of the arena plays result files of the local judge (`judge.py --trace`), which use the same format (`ControlTraceFile`, validated by `parseControlTraceFile`). Each testcase of a trace has a `kind` of the simulated system (`cart`: a cart on a rail, the default; `tank`: the water level of a tank), which selects the drawing, metrics and charts (`SCENES` in `src/components/ControlVisualizerScenes.tsx`) and the variables of the rows (`TRACE_KINDS` in `lib/controlContest.ts`). A problem with a new kind of system needs both to be extended.
- Codes and traces of others become readable at the earliest of the game's `endAt`, the freeze of its week and the end of the athlon. With `Game.duration`, submissions are accepted only during the participant's run, as in reversing-diff.

### TSGbot Games Relay
In the `tsgbot-games-relay` game (`src/routes/arenas/tsgbot-games-relay.tsx`, `gameRules/tsgbot-games-relay`), the game bots of TSG Slack (`hakatashi/slackbot`) run one after another in a Slack-like chat, and participants compete for the total time to clear them all.

- `TsgbotGamesRelayConfiguration` (`src/lib/schema.d.ts`) holds the `stages[]` in order, the `emojis` map (name → image URL or character) and `interludeSeconds` (default 3). Each stage is a discriminated union on `type` (`ate-quiz`, `hangman`, `hit-and-blow`, `hayaoshi`, `ricochet-robots`, `shogi`, `ahokusa`) and holds the problem, the hints with their times and the answers. Everything is pregenerated by the scripts in `decathlon-infra/scripts/tsgbot-games-relay/` (see `decathlon-infra/docs/tsgbot-games-relay.md`), so all the participants get the same problems. Answers live in the configuration and are judged on the client (participants are trusted).
- The stage engines in `lib/tsgbotGamesRelay/` are deterministic ports of the original bots (the same messages, timings, judges and penalties). The state of a stage is not stored: `replayStage` replays the participant's messages (`log` of the progress document) from the start of the stage, which also restores the chat after a reload. Keep engines pure and deterministic.
- The time limit of a stage is the original bot's limit, at most 300 seconds, or 180 seconds for bots without an explicit limit (`getStageTimeLimit`). A failed, skipped or unreached stage counts as its time limit plus 30 seconds (`getFailedStageSeconds`), and a cleared stage counts at most as much.
- The run is managed by the generic participation (`Game.duration`; `getRecommendedDuration` gives the sum of the time limits plus margins). The progress is `games/{gameId}/tsgbotGamesRelayProgress/{uid}` (`currentStage`, `currentStageStartedAt`, `results`, `log`); `firestore.rules` accepts writes only during the run. `resetGameSubmission` deletes it.
- Score: `rawScore` = 1 and `tiebreakScore` = the total seconds (`computeRelayTotals`; unreached stages count as failures, so the value only decreases). Use `score-and-rank` with `rankRatio: 1`, `tiebreakOrder: 'asc'`, `maxRawScore: 1` and `isScoreUserEditable: false`. The clear count is shown in the arena only.
- `endedAt` and `currentStageStartedAt` are written with `serverTimestamp()`, so they are null in the local snapshot until the write is acknowledged; code reading them must handle null.
- User statistics (`src/components/tsgbotGamesRelay/Stats.tsx`): the `getTsgbotGamesRelayStats` callable function (`functions/src/tsgbotGamesRelay.ts`) returns the ended stage results of all the participants (`status` and `rawSeconds` = elapsed seconds + penalties). It is available to participants whose own run is over (all stages ended, finished or past the deadline), to game admins (`Game.admins`; without participating) and to everyone after the game has ended. The client builds the per-bot rankings with `buildRelayStageStats` (`lib/tsgbotGamesRelayStats.ts`): only cleared users are ranked (ties share a rank), and the viewer's own rank per bot is shown.
- Firestore cannot store nested arrays, so two-dimensional data in a stage is flattened (e.g. the rows of an ahokusa board are strings of concatenated emoji).
- The 9マス将棋 stage fetches the precomputed replies of the AI from `stage.repliesUrl` (gzipped JSON in Cloud Storage, served with `Content-Encoding: gzip`; the bucket's CORS must allow the site). Ate-quiz stages may set `solvedByAnswer` to reply differently depending on the accepted answer (wadokaichin, emoji-quiz).

### Codegolf Hidden Testcases
By default the `codegolf` game judges with `configuration.testcases`, all of which are public (every existing game). A game with a `games/{gameId}/secrets/codegolf` document (`CodegolfSecret`, not readable from clients) judges with its testcases instead, which allows hidden ones.

- Each secret testcase has `name`, `input`, `output` and `isSample`. `configuration.testcases` is then only the list of samples shown in the rule, so keep it in line with the `isSample` testcases.
- `onSubmissionCreated` enqueues all the secret testcases with a longer `timeoutMs` (5 seconds per testcase plus 10 seconds; the worker runs them one after another in one container, so keep the testcases few, e.g. 20), and `processCodegolfExecution` records `name` and `isSample` per testcase. For hidden (non-sample) testcases, `stdin`, `stdout` and `stderr` are stored as null and only the status and the duration are shown. The ranking is unchanged (a submission is valid only if all the testcases pass).

### Codegolf Per-Participant Runs and Reference Scoring
- A codegolf game with `Game.duration` is played in per-participant runs, as in reversing-diff: the problem is hidden until the participant starts, submissions are accepted only during the run (`firestore.rules` and `onSubmissionCreated`), others' codes become readable at `getSubmissionRevealTime`, and the tiebreak score is the time from the participant's start to their latest shortest submission (ms). `resetGameSubmission` deletes the submissions and the ranking entry.
- `CodegolfConfiguration.sizeUnit` selects how the size of a code is counted (`getCodegolfCodeSize` in `lib/codegolf.ts`, mirrored in `isValidCodegolfSubmission` of `firestore.rules`): `'bytes'` is the UTF-8 byte length, as in the contests of esolang-battle-2, and is used from advent-2026. The default `'characters'` (the JavaScript string length) is kept for the earlier games. Reference sizes must be counted in the same unit.
- `CodegolfConfiguration.scoring: 'reference'` scores each language against the author's reference solution (`languages[].referenceSize`, also shown in the arena): fullPoint × 8 / (max(0, size − referenceSize) + 8), where fullPoint = maxPoint / number of languages. The sum is multiplied by 1 + 0.05 × (total bytes by which the reference solutions are beaten), capped at `maxPoint` (`lib/codegolf.ts`). The default `'relative'` scoring gives the full point to the shortest code of all the players. `rawScore` is the point itself, so use the `score` score configuration with `maxRawScore` = `maxPoint`.

### Rule Categories
`Game.ruleCategories` is an array of `DocumentReference<Rule>` pointing to documents in the `rules` collection. Categories are displayed as chips on the game detail page. The `rules` collection is admin-only writable; pages at `/rules` and `/rules/{ruleId}` allow admins to manage rule documents with Markdown descriptions.

### Athlon Names
Athlon names (e.g. "Decathlon", "Heptathlon") are generated dynamically by `getAthlonName(n)` in `src/lib/const.ts`, which covers 0–100 using Greek/Latin numeral prefixes with elision rules. Do not hardcode athlon names — always call this function.

### Code Execution Pipeline

For game types that run code (esolang, codegolf, quantum-computing, sql, reversing-diff, bitflip-procon, control-contest), Firebase Cloud Functions and the **esolang-battle-2** worker (separate repo at `../esolang-battle-2`) collaborate via a BullMQ queue backed by Redis.

#### Regular submission (`games/{gameId}/submissions/{submissionId}`)

```
Frontend
  └─ addDoc → games/{gameId}/submissions/{id}  status: 'pending'
        │
        ▼ Firestore trigger
functions/src/submissions.ts: onSubmissionCreated
  ├─ Validate submission (adjacency check, etc.)
  ├─ Update status → 'executing'
  └─ Enqueue job to BullMQ queue "decathlon"
       { gameId, submissionId, imageId, code (base64), testcases }
        │
        ▼ esolang-battle-2 Worker
apps/worker/src/jobs/decathlon.ts: processDecathlonSubmission
  ├─ runAllTestCasesInSingleContainer() — runs Docker container (timeout: 20s)
  └─ Write to executions/{submissionId} in Firestore
       { gameId, submissionId, results[], error, completedAt }
        │
        ▼ Firestore trigger
functions/src/executions.ts: onExecutionCreated
  ├─ Route to handler based on gameId/rule
  │   processEsolangExecution / processCodegolfExecution / etc.
  ├─ Update submission status and testcases (success / failed / error)
  └─ On success: update ranking and score
```

#### Esolang code test (`esolangTestSubmissions/{submissionId}`)

```
Frontend
  └─ addDoc → esolangTestSubmissions/{id}  status: 'pending'
        │
        ▼ Firestore trigger
functions/src/submissions.ts: onEsolangTestSubmissionCreated
  ├─ Update status → 'executing'
  └─ Enqueue job to BullMQ queue "decathlon"
       { gameId: 'esolang-test', submissionId, imageId, code (base64), testcases }
        │
        ▼ esolang-battle-2 Worker (same processDecathlonSubmission flow)
        │
        ▼ Firestore trigger
functions/src/executions.ts: onExecutionCreated → processEsolangTestExecution
  └─ Update esolangTestSubmissions/{id}: status, stdout, stderr, duration
       (success / error)
```

#### Key notes

- The **esolang-battle-2 Worker** runs as a separate process (separate server) and connects to the same Firebase project (`tsg-decathlon`) Firestore and the same Redis instance.
- Code is passed to BullMQ jobs as base64 (`codeEncoding: 'base64'`).
- If the worker fails to write to `executions/` after Docker execution, the submission status stays stuck at `'executing'` forever. The frontend has a 90-second client-side timeout as a safety net (`src/routes/arenas/esolang.tsx`).
- The `executions/` collection acts as a one-way handoff: the worker writes, Cloud Functions read and react.
- Jobs are removed from Redis when they finish (`removeOnComplete`). The Redis has little memory, and while it is full, enqueueing fails and submissions stay `executing`.

## Tech Stack

- **Frontend**: Solid.js, SolidStart, Vinxi, SUID (Material Design), SCSS
- **Backend**: Firebase Cloud Functions (Node 24), Firestore, Cloud Storage
- **Testing**: Playwright — 5 browser profiles (Chromium, Firefox, WebKit, iPhone 15, Pixel 7)
- **Language**: TypeScript with strict mode throughout
- **Linting**: ESLint with `@hakatashi/eslint-config`

## Firebase Project

- Project ID: `tsg-decathlon`
- Firestore security rules: `firestore.rules`
- Storage rules: `storage.rules`
- Functions environment variables are in `functions/.env` (git-ignored; stored in GitHub secret `FUNCTIONS_DOTENV`)

## CI/CD

GitHub Actions (`.github/workflows/test.yml`) runs on every push:
1. Type-check (`tsc --noEmit`)
2. Build
3. Playwright E2E tests (all 5 browsers)
4. Deploy preview to Firebase Hosting
5. On `main`: deploy Firestore rules, functions, and hosting live channel

## Implementation Guidelines

### Always verify after changes
After any code change, run all three checks before considering the task done:
```sh
npm run lint       # auto-fixes what it can; remaining output = problems to fix
npx tsc --noEmit   # must produce no output (no errors)
npm run build      # must succeed
```

If UI changes affect any element captured by Playwright screenshot tests (e.g. the header), update the snapshot assets too:
```sh
npx playwright test --update-snapshots
```
Snapshot files live in `tests/e2e.spec.ts-snapshots/` and must be committed alongside the code change.

### Code comments
Write code comments (including JSDoc and comments in `firestore.rules`) in English as a rule. User-facing text such as UI labels and messages stays in Japanese. Existing Japanese comments may be left as they are, but new or rewritten comments should be in English.

### Linting
Both the frontend and functions have separate ESLint configs based on `@hakatashi/eslint-config/typescript.js`.

- **Frontend**: `npm run lint` (runs `eslint . --fix` from the repo root, ignores `functions/`)
- **Functions**: `cd functions && npm run lint`

`npm run lint` uses `--fix`, so it auto-corrects formatting and import order in place. Always run it and check whether any unfixable warnings or errors remain in the output after auto-fix.

Key rules enforced by `@hakatashi/eslint-config`:
- **Import order**: imports are sorted alphabetically within each group (type imports last). The auto-fixer handles this, but write imports in sorted order to avoid unnecessary diffs.
- **Line length**: maximum 150 characters (`@stylistic/js/max-len`).
- **No non-null assertions** (`@typescript-eslint/no-non-null-assertion`): use optional chaining or explicit null checks instead.
- **No warning comments**: do not leave `TODO:`, `FIXME:`, or `XXX:` comments.
- Standard TypeScript strict rules apply throughout.

Some pre-existing warnings exist in the codebase (e.g. `react/prop-types`, `max-params`). New code should not introduce new warnings.

### Styling policy
- **Choose the right SUID component** for the job (e.g. `Stack` for flex layout, `Container` for max-width centering, `Typography` for text, `Divider` for separators). This is the primary way to avoid writing CSS.
- When individual style properties are needed beyond what the SUID component selection provides, write them in a **CSS Module** (`.module.css`) co-located with the route or component file. Do not use `sx` as a substitute for CSS.
- The `sx` prop is acceptable for SUID-specific theming values (e.g. `sx={{my: 2}}` using the spacing scale, or `sx={{color: 'text.secondary'}}` using the theme palette), but avoid encoding arbitrary pixel values or layout logic in `sx`.
- Global styles in `src/app.css` cover base resets and the `.markdown` class. Do not add new rules there.

### Doc and Collection components
Always use `Doc` and `Collection` from `~/components/` to render Firestore data — never access `.data` directly in JSX without these wrappers. They handle loading skeletons and error display consistently.

- **`Doc`** — for a single document (`useFirestore(docRef)`). Renders `Skeleton` while loading, calls children with the typed document when available. Pass `fallback` for the "document does not exist" case.
- **`Collection`** — for a collection query (`useFirestore(query(...))`). Renders `Skeleton` while loading, calls children via `<For>`. Pass `empty` for the zero-results case.

`useFirestore` can be called inside a `Collection` render function (it's inside the reactive component tree), e.g. fetching a related document per list item. This is safe and used throughout the codebase.

### Firestore + Solid.js reactivity
`useFirestore(ref)` returns a reactive store `{data, loading, error}` and must be called **synchronously at component creation time** or inside a `createEffect`. Never call it inside `createMemo` or conditional branches, as Solid.js cannot track subscriptions created outside a reactive root.

When a Firestore ref depends on async state (e.g., the authenticated user's UID), use the `createSignal` + `createEffect` pattern:
```ts
const [userData, setUserData] = createSignal<UseFireStoreReturn<User | null | undefined> | null>(null);
createEffect(() => {
    if (authState.data) {
        const userRef = doc(db, 'users', authState.data.uid) as DocumentReference<User>;
        setUserData(useFirestore(userRef)); // called inside createEffect = safe
    }
});
```
This pattern is used in `Header.tsx` and in the rules pages for the admin check.

### Global admin check (users.isAdmin)
To check whether the current user is a global admin, load the user document reactively (see pattern above) and derive a memo:
```ts
const isAdmin = createMemo(() => userData()?.data?.isAdmin === true);
```
Wrap admin-only UI in `<Show when={isAdmin()}>`. In `firestore.rules`, use `get(/databases/$(database)/documents/users/$(request.auth.uid)).data.isAdmin == true`.

### Markdown rendering
Use `SolidMarkdown` with the global `.markdown` class and `remarkGfm`:
```tsx
import remarkGfm from 'remark-gfm';
import {SolidMarkdown} from 'solid-markdown';

<SolidMarkdown class="markdown" children={content} remarkPlugins={[remarkGfm]} linkTarget="_blank"/>
```
The `.markdown` class (defined in `src/app.css`) handles word-break, link colour, image sizing, and inline code styling.

### Firestore writes
- Use `addDoc` when the document ID should be auto-generated.
- Use `setDoc(doc(db, collection, id), data)` when the caller specifies the ID.
- Use `serverTimestamp()` for `createdAt`/`updatedAt` fields. Immediately after a write the local pending state may have a `null`-like timestamp, so null-check before calling `formatTimestamp`.

### KaTeX rendering
Game rule pages display score calculation formulas using KaTeX. To render math inline, import `katex` and its CSS (`katex/dist/katex.min.css`), call `katex.renderToString(expression, {throwOnError: false})`, and inject the result via `innerHTML` (e.g. `<span innerHTML={rendered} />`). Do not use a React/Solid KaTeX wrapper — direct `innerHTML` injection is the established pattern here.

### Schema and Firestore rules
- Add new Firestore document shapes to `src/lib/schema.d.ts` (cast refs with `as CollectionReference<T>` / `as DocumentReference<T>`).
- Add corresponding rules to `firestore.rules` for every new collection. Validate field types and allowed keys explicitly; Firestore rules do not infer them.
- The `UseFireStoreReturn<T>` type is defined in `schema.d.ts` — import it from `~/lib/schema`, not from `solid-firebase`.
