import {Link} from '@solidjs/meta';
import {createEffect, For} from 'solid-js';
import {tokenizeMathText} from '~/lib/listeningMath';

const KATEX_VERSION = '0.16.10';

interface Katex {
	render: (expression: string, element: HTMLElement, options: {displayMode: boolean, throwOnError: boolean}) => void,
}

let katexPromise: Promise<Katex> | null = null;
const loadKatex = () => {
	if (katexPromise === null) {
		katexPromise = import(/* @vite-ignore */ `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.mjs`).then((module: {default: Katex}) => module.default);
	}
	return katexPromise;
};

const Math = (props: {expression: string, display: boolean}) => {
	let ref!: HTMLSpanElement;

	createEffect(async () => {
		const katex = await loadKatex();
		katex.render(props.expression, ref, {displayMode: props.display, throwOnError: false});
	});

	return <span ref={ref} style={props.display ? {display: 'block', 'text-align': 'center', margin: '0.5em 0'} : undefined}>{props.expression}</span>;
};

/**
 * `$...$` と `$$...$$` で数式を含められるプレーンテキストを表示する。
 * Markdown としては解釈しない (数式中の記号が Markdown の記法と干渉しないようにするため)。
 */
const MathText = (props: {content: string}) => (
	<div style={{'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere'}}>
		<Link rel="stylesheet" href={`https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.css`}/>
		<For each={tokenizeMathText(props.content)}>
			{(token) => (
				token.type === 'text' ? token.value : <Math expression={token.value} display={token.type === 'display'}/>
			)}
		</For>
	</div>
);

export default MathText;
